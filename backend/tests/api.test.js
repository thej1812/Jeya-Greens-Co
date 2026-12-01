import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { createApp } from "../app.js"

describe("Coconut API Integration Tests (Native HTTP via Named Pipe)", () => {
  let server
  let pipe
  let adminToken

  function apiRequest({ method = "GET", path = "/", headers = {}, body = null }) {
    return new Promise((resolve, reject) => {
      let payload = null
      const reqHeaders = {
        "x-forwarded-for": "127.0.0.1",
        ...headers,
      }

      if (Buffer.isBuffer(body)) {
        payload = body
        reqHeaders["Content-Length"] = body.length
      } else if (body && typeof body === "object") {
        payload = JSON.stringify(body)
        if (!reqHeaders["Content-Type"]) {
          reqHeaders["Content-Type"] = "application/json"
        }
        reqHeaders["Content-Length"] = Buffer.byteLength(payload)
      } else if (typeof body === "string") {
        payload = body
        reqHeaders["Content-Length"] = Buffer.byteLength(payload)
      }

      const req = http.request(
        {
          socketPath: pipe,
          path,
          method,
          headers: reqHeaders,
        },
        (res) => {
          const chunks = []
          res.on("data", (chunk) => {
            chunks.push(chunk)
          })
          res.on("end", () => {
            const raw = Buffer.concat(chunks).toString("utf8")
            let json = null
            try {
              json = JSON.parse(raw)
            } catch {}
            resolve({
              status: res.statusCode,
              headers: res.headers,
              text: () => Promise.resolve(raw),
              json: () => Promise.resolve(json),
            })
          })
        },
      )

      req.on("error", reject)
      if (payload) req.write(payload)
      req.end()
    })
  }

  function createMultipart({ fields = {}, file = null }) {
    const boundary = "----TestBoundary" + Math.random().toString(36).slice(2)
    const chunks = []

    for (const [key, val] of Object.entries(fields)) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
        ),
      )
    }

    if (file) {
      const header = `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldname || "image"}"; filename="${file.filename || "test.jpg"}"\r\nContent-Type: ${file.mimetype || "image/jpeg"}\r\n\r\n`
      chunks.push(Buffer.from(header))
      chunks.push(file.buffer)
      chunks.push(Buffer.from("\r\n"))
    }

    chunks.push(Buffer.from(`--${boundary}--\r\n`))

    return {
      contentType: `multipart/form-data; boundary=${boundary}`,
      body: Buffer.concat(chunks),
    }
  }

  before(async () => {
    process.env.NODE_ENV = "test"
    process.env.JWT_SECRET = "super-secret-jwt-key-with-over-32-characters-for-testing"
    process.env.ADMIN_USERNAME = "testadmin"
    process.env.ADMIN_PASSWORD = "testpassword123"
    process.env.MAX_IMAGE_SIZE_MB = "10"
    process.env.MOCK_SMTP = "true"

    pipe = "\\\\.\\pipe\\coconut-test-api-" + Date.now()
    const app = createApp()
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(pipe, resolve))

    // Pre-authenticate admin for protected tests
    const loginRes = await apiRequest({
      method: "POST",
      path: "/api/auth/login",
      body: { username: "testadmin", password: "testpassword123" },
    })
    const loginJson = await loginRes.json()
    adminToken = loginJson?.data?.token
  })

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it("GET /api/health should return ok status", async () => {
    const res = await apiRequest({ method: "GET", path: "/api/health" })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.data.status, "ok")
  })

  it("POST /api/products should reject unauthenticated requests with 401", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/products",
      body: { name: "Coconut Water", type: "Drink" },
    })
    assert.equal(res.status, 401)
    const body = await res.json()
    assert.equal(body.success, false)
  })

  it("POST /api/gallery should reject unauthenticated requests with 401", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/gallery",
      body: { caption: "Harvesting fresh coconuts" },
    })
    assert.equal(res.status, 401)
    const body = await res.json()
    assert.equal(body.success, false)
  })

  it("GET /api/admin/dashboard should reject unauthenticated requests with 401", async () => {
    const res = await apiRequest({
      method: "GET",
      path: "/api/admin/dashboard",
    })
    assert.equal(res.status, 401)
    const body = await res.json()
    assert.equal(body.success, false)
  })

  it("POST /api/auth/login should reject empty credentials with 400", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/auth/login",
      body: { username: "", password: "" },
    })
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.success, false)
  })

  it("POST /api/auth/login should reject incorrect password with 401", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/auth/login",
      body: { username: "testadmin", password: "wrongpassword" },
    })
    assert.equal(res.status, 401)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /invalid username or password/i)
  })

  it("POST /api/auth/login should authenticate valid admin and issue JWT + HttpOnly cookie", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/auth/login",
      body: { username: "testadmin", password: "testpassword123" },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.ok(body.data.token)
    assert.equal(body.data.admin.username, "testadmin")

    const setCookie = res.headers["set-cookie"]
    assert.ok(setCookie, "Response should set-cookie")
    const cookieStr = Array.isArray(setCookie) ? setCookie.join("; ") : String(setCookie)
    assert.match(cookieStr, /adminToken=/i)
    assert.match(cookieStr, /HttpOnly/i)
  })

  it("GET /api/auth/me should verify active admin session via Bearer token", async () => {
    const meRes = await apiRequest({
      method: "GET",
      path: "/api/auth/me",
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(meRes.status, 200)
    const meBody = await meRes.json()
    assert.equal(meBody.data.admin.username, "testadmin")
  })

  it("GET /api/auth/me should verify active admin session via HttpOnly cookie", async () => {
    const loginRes = await apiRequest({
      method: "POST",
      path: "/api/auth/login",
      body: { username: "testadmin", password: "testpassword123" },
    })
    const setCookie = loginRes.headers["set-cookie"]
    const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : String(setCookie)
    const tokenMatch = cookieHeader.match(/adminToken=([^;]+)/)
    assert.ok(tokenMatch)

    const meRes = await apiRequest({
      method: "GET",
      path: "/api/auth/me",
      headers: { Cookie: `adminToken=${tokenMatch[1]}` },
    })
    assert.equal(meRes.status, 200)
    const meBody = await meRes.json()
    assert.equal(meBody.data.admin.username, "testadmin")
  })

  it("POST /api/auth/logout should clear the admin session cookie", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/auth/logout",
    })
    assert.equal(res.status, 200)
    const setCookie = res.headers["set-cookie"]
    assert.ok(setCookie)
    const cookieStr = Array.isArray(setCookie) ? setCookie.join("; ") : String(setCookie)
    assert.match(cookieStr, /adminToken=;/i)
  })

  // ==========================================
  // Image Upload Size & Validation Tests (10 MB)
  // ==========================================

  it("POST /api/products should reject an image exceeding 10 MB with 413 and clear message", async () => {
    const oversizedBuffer = Buffer.alloc(10.5 * 1024 * 1024)
    oversizedBuffer.set([0xff, 0xd8, 0xff, 0xe0], 0) // JPEG header

    const multipart = createMultipart({
      fields: { name: "Oversized Coconut Oil", type: "Care" },
      file: {
        fieldname: "image",
        filename: "large.jpg",
        mimetype: "image/jpeg",
        buffer: oversizedBuffer,
      },
    })

    const res = await apiRequest({
      method: "POST",
      path: "/api/products",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": multipart.contentType,
      },
      body: multipart.body,
    })

    assert.equal(res.status, 413)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /10 MB/i)
  })

  it("POST /api/gallery should reject missing image with 400", async () => {
    const multipart = createMultipart({
      fields: { title: "Pongal Event", description: "Event description" },
    })

    const res = await apiRequest({
      method: "POST",
      path: "/api/gallery",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": multipart.contentType,
      },
      body: multipart.body,
    })

    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /Please choose an image to upload/i)
  })

  it("POST /api/gallery should reject a gallery image exceeding 10 MB with 413", async () => {
    const oversizedBuffer = Buffer.alloc(10.5 * 1024 * 1024)
    oversizedBuffer.set([0xff, 0xd8, 0xff, 0xe0], 0)

    const multipart = createMultipart({
      fields: { caption: "Oversized plantation photo" },
      file: {
        fieldname: "image",
        filename: "large-gallery.jpg",
        mimetype: "image/jpeg",
        buffer: oversizedBuffer,
      },
    })

    const res = await apiRequest({
      method: "POST",
      path: "/api/gallery",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": multipart.contentType,
      },
      body: multipart.body,
    })

    assert.equal(res.status, 413)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /10 MB/i)
  })

  it("POST /api/products should reject non-image file with 400", async () => {
    const fakeBuffer = Buffer.from("<html><body>Not an image</body></html>")

    const multipart = createMultipart({
      fields: { name: "Fake Image Product", type: "Care" },
      file: {
        fieldname: "image",
        filename: "script.jpg",
        mimetype: "image/jpeg",
        buffer: fakeBuffer,
      },
    })

    const res = await apiRequest({
      method: "POST",
      path: "/api/products",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": multipart.contentType,
      },
      body: multipart.body,
    })

    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /not a valid image/i)
  })

  it("POST /api/products should reject disallowed mime types with 400", async () => {
    const pdfBuffer = Buffer.from("%PDF-1.4 header text")

    const multipart = createMultipart({
      fields: { name: "Document Product", type: "Care" },
      file: {
        fieldname: "image",
        filename: "manual.pdf",
        mimetype: "application/pdf",
        buffer: pdfBuffer,
      },
    })

    const res = await apiRequest({
      method: "POST",
      path: "/api/products",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": multipart.contentType,
      },
      body: multipart.body,
    })

    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /Only JPG, JPEG, PNG, and WebP/i)
  })

  // ==========================================
  // Contact Us API Tests
  // ==========================================

  it("POST /api/contact should reject missing or invalid fields with 400", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/contact",
      body: { name: "", email: "invalid-email", enquiry: "", message: "" },
    })
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.ok(body.errors?.email)
    assert.ok(body.errors?.name)
  })

  it("POST /api/contact should accept valid enquiry submission with 200", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/contact",
      body: {
        name: "Test Customer",
        email: "customer@example.com",
        enquiry: "Wholesale Coconut Sweets",
        message: "Hello, I would like to enquire about placing a bulk order for Coconut Burfi.",
      },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.match(body.message, /in touch soon/i)
  })

  it("POST /api/contact should accept new Contact Page fields (firstName, lastName, phone, company, subject, message)", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/contact",
      body: {
        firstName: "Priya",
        lastName: "Sharma",
        email: "priya.sharma@example.com",
        phone: "+91 98765 43210",
        company: "Green Living Organics",
        subject: "Partnership & Bulk Supply",
        message: "We are interested in stocking Jeya Greens organic coconut oil and snacks in our retail stores.",
      },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.match(body.message, /in touch soon/i)
  })

  it("POST /api/contact should validate field-specific errors for Contact Page fields", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/contact",
      body: {
        firstName: "",
        lastName: "Sharma",
        email: "not-an-email",
        phone: "badphone",
        subject: "",
        message: "",
      },
    })
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.ok(body.errors?.firstName)
    assert.ok(body.errors?.email)
    assert.ok(body.errors?.phone)
    assert.ok(body.errors?.subject)
    assert.ok(body.errors?.message)
  })

  // ==========================================
  // Category API Tests
  // ==========================================

  it("GET /api/categories should return 200 and categories array", async () => {
    const res = await apiRequest({ method: "GET", path: "/api/categories" })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.ok(Array.isArray(body.data))
  })

  it("POST /api/categories should reject unauthenticated requests with 401", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/categories",
      body: { name: "Beverages" },
    })
    assert.equal(res.status, 401)
  })

  it("POST /api/categories should create new category when authenticated with 201", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/categories",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { name: "Organic Snacks" },
    })
    assert.equal(res.status, 201)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.data.name, "Organic Snacks")
  })

  it("POST /api/categories should reject duplicate category names (case-insensitive) with 409", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/categories",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { name: "organic snacks" },
    })
    assert.equal(res.status, 409)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.match(body.message, /already exists/i)
  })

  // ==========================================
  // CORS & Preflight Tests
  // ==========================================

  it("OPTIONS /api/products preflight should succeed with 204 and correct CORS headers for Vercel origin", async () => {
    const res = await apiRequest({
      method: "OPTIONS",
      path: "/api/products",
      headers: {
        Origin: "https://jeya-greens-co.vercel.app",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "Content-Type,Authorization",
      },
    })
    assert.equal(res.status, 204)
    assert.equal(res.headers["access-control-allow-origin"], "https://jeya-greens-co.vercel.app")
    assert.equal(res.headers["access-control-allow-credentials"], "true")
    assert.ok(res.headers["access-control-allow-methods"]?.includes("GET"))
    assert.ok(res.headers["access-control-allow-methods"]?.includes("OPTIONS"))
    assert.ok(res.headers["access-control-allow-headers"]?.includes("Content-Type"))
  })

  it("GET /api/products should include Access-Control-Allow-Origin for Vercel origin", async () => {
    const res = await apiRequest({
      method: "GET",
      path: "/api/products",
      headers: { Origin: "https://jeya-greens-co.vercel.app" },
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers["access-control-allow-origin"], "https://jeya-greens-co.vercel.app")
    assert.equal(res.headers["access-control-allow-credentials"], "true")
  })

  it("GET /api/gallery should include Access-Control-Allow-Origin for Vercel origin", async () => {
    const res = await apiRequest({
      method: "GET",
      path: "/api/gallery",
      headers: { Origin: "https://jeya-greens-co.vercel.app" },
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers["access-control-allow-origin"], "https://jeya-greens-co.vercel.app")
    assert.equal(res.headers["access-control-allow-credentials"], "true")
  })

  it("GET /api/health should allow Vercel origin and return 200", async () => {
    const res = await apiRequest({
      method: "GET",
      path: "/api/health",
      headers: { Origin: "https://jeya-greens-co.vercel.app" },
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers["access-control-allow-origin"], "https://jeya-greens-co.vercel.app")
  })

  it("CORS should reject unauthorized origin with 403 and no allow header", async () => {
    const res = await apiRequest({
      method: "GET",
      path: "/api/products",
      headers: { Origin: "https://unauthorized-malicious-site.com" },
    })
    assert.equal(res.status, 403)
    assert.equal(res.headers["access-control-allow-origin"], undefined)
  })

  it("OPTIONS /api/auth/login preflight should allow custom domains and localhost:5173", async () => {
    const allowedOrigins = [
      "https://www.jeyagreensandco.in",
      "https://jeyagreensandco.in",
      "http://localhost:5173",
    ]

    for (const origin of allowedOrigins) {
      const res = await apiRequest({
        method: "OPTIONS",
        path: "/api/auth/login",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type,Authorization",
        },
      })
      assert.equal(res.status, 204)
      assert.equal(res.headers["access-control-allow-origin"], origin)
      assert.equal(res.headers["access-control-allow-credentials"], "true")
      assert.ok(res.headers["access-control-allow-methods"]?.includes("POST"))
      assert.ok(res.headers["access-control-allow-methods"]?.includes("OPTIONS"))
      assert.ok(res.headers["access-control-allow-headers"]?.includes("Content-Type"))
      assert.ok(res.headers["access-control-allow-headers"]?.includes("Authorization"))
    }
  })

  it("OPTIONS /api/auth/me preflight should succeed with 204 for https://www.jeyagreensandco.in", async () => {
    const res = await apiRequest({
      method: "OPTIONS",
      path: "/api/auth/me",
      headers: {
        Origin: "https://www.jeyagreensandco.in",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "Authorization",
      },
    })
    assert.equal(res.status, 204)
    assert.equal(res.headers["access-control-allow-origin"], "https://www.jeyagreensandco.in")
    assert.equal(res.headers["access-control-allow-credentials"], "true")
  })

  it("POST /api/auth/login and GET /api/auth/me should work with CORS credentials from custom domain", async () => {
    const loginRes = await apiRequest({
      method: "POST",
      path: "/api/auth/login",
      headers: {
        Origin: "https://www.jeyagreensandco.in",
        "x-forwarded-proto": "https",
      },
      body: { username: "testadmin", password: "testpassword123" },
    })
    assert.equal(loginRes.status, 200)
    assert.equal(loginRes.headers["access-control-allow-origin"], "https://www.jeyagreensandco.in")
    assert.equal(loginRes.headers["access-control-allow-credentials"], "true")

    const setCookieHeader = loginRes.headers["set-cookie"]?.[0] || ""
    assert.match(setCookieHeader, /adminToken=/)
    assert.match(setCookieHeader, /HttpOnly/i)
    assert.match(setCookieHeader, /SameSite=None/i)
    assert.match(setCookieHeader, /Secure/i)

    const cookiePair = setCookieHeader.split(";")[0]
    const meWithCookie = await apiRequest({
      method: "GET",
      path: "/api/auth/me",
      headers: {
        Origin: "https://www.jeyagreensandco.in",
        Cookie: cookiePair,
      },
    })
    assert.equal(meWithCookie.status, 200)
    assert.equal(meWithCookie.headers["access-control-allow-origin"], "https://www.jeyagreensandco.in")
    assert.equal(meWithCookie.headers["access-control-allow-credentials"], "true")

    // Also verify stale cookie does not block a valid Bearer token
    const loginBody = await loginRes.json()
    const meWithStaleCookieAndBearer = await apiRequest({
      method: "GET",
      path: "/api/auth/me",
      headers: {
        Origin: "https://jeyagreensandco.in",
        Cookie: "adminToken=invalid.stale.token",
        Authorization: `Bearer ${loginBody.data.token}`,
      },
    })
    assert.equal(meWithStaleCookieAndBearer.status, 200)
    assert.equal(meWithStaleCookieAndBearer.headers["access-control-allow-origin"], "https://jeyagreensandco.in")
  })

  it("GET /api/testimonials should return 200 and testimonials array", async () => {
    const res = await apiRequest({ method: "GET", path: "/api/testimonials" })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.ok(Array.isArray(body.data))
  })

  it("POST /api/testimonials should reject unauthenticated requests with 401", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/testimonials",
      body: { name: "Test User", text: "Great products!" },
    })
    assert.equal(res.status, 401)
  })

  let createdTestimonialId
  it("POST /api/testimonials should create testimonial when authenticated with 201", async () => {
    const res = await apiRequest({
      method: "POST",
      path: "/api/testimonials",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { name: "Ananya Rao", text: "Exceptional quality and authentic flavor." },
    })
    assert.equal(res.status, 201)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.data.name, "Ananya Rao")
    assert.equal(body.data.text, "Exceptional quality and authentic flavor.")
    createdTestimonialId = body.data._id
  })

  it("GET /api/testimonials/:id should return single testimonial with 200", async () => {
    assert.ok(createdTestimonialId)
    const res = await apiRequest({
      method: "GET",
      path: `/api/testimonials/${createdTestimonialId}`,
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.data.name, "Ananya Rao")
  })

  it("PUT /api/testimonials/:id should update testimonial when authenticated with 200", async () => {
    assert.ok(createdTestimonialId)
    const res = await apiRequest({
      method: "PUT",
      path: `/api/testimonials/${createdTestimonialId}`,
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { name: "Ananya Rao", text: "Updated: Truly exceptional coconut products!" },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.data.text, "Updated: Truly exceptional coconut products!")
  })

  it("DELETE /api/testimonials/:id should delete testimonial when authenticated with 200", async () => {
    assert.ok(createdTestimonialId)
    const res = await apiRequest({
      method: "DELETE",
      path: `/api/testimonials/${createdTestimonialId}`,
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)

    // Confirm it's gone
    const checkRes = await apiRequest({
      method: "GET",
      path: `/api/testimonials/${createdTestimonialId}`,
    })
    assert.equal(checkRes.status, 404)
  })
})
