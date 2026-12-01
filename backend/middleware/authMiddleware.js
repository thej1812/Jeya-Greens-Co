import jwt from "jsonwebtoken"
import { config } from "../config/env.js"
import AppError from "../utils/AppError.js"

/**
 * Requires a valid admin JWT, provided either via the secure `adminToken` HttpOnly cookie
 * or the `Authorization: Bearer <token>` header.
 */
export function protect(req, _res, next) {
  const cookieToken = req.cookies?.adminToken || null
  let bearerToken = null

  if (req.headers?.authorization) {
    const parts = req.headers.authorization.split(" ")
    if (parts[0] === "Bearer" && parts[1]) {
      bearerToken = parts[1]
    }
  }

  const candidates = [cookieToken, bearerToken].filter(Boolean)

  if (candidates.length === 0) {
    return next(new AppError("Not authorized. Please log in.", 401))
  }

  let lastError = null
  for (const token of candidates) {
    try {
      const payload = jwt.verify(token, config.jwtSecret, {
        algorithms: ["HS256"],
      })

      if (payload.role !== "admin") {
        return next(new AppError("Not authorized. Admin access required.", 403))
      }

      req.admin = { username: payload.username }
      return next()
    } catch (error) {
      lastError = error
    }
  }

  const message =
    lastError?.name === "TokenExpiredError"
      ? "Your session has expired. Please log in again."
      : "Not authorized. Please log in."
  next(new AppError(message, 401))
}
