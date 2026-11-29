
import { useLayoutEffect, useRef } from "react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

import Menu from "../components/Menu"
import Footer from "../components/Footer"

gsap.registerPlugin(ScrollTrigger)

const A = "/assets"

export default function AboutUs() {
  const root = useRef<HTMLDivElement>(null)

  // Same scroll reveal animation as Review.jsx
  useLayoutEffect(() => {
    if (!root.current) return

    const context = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((element) => {
        gsap.from(element, {
          y: 55,
          opacity: 0,
          duration: 0.9,
          ease: "power3.out",
          scrollTrigger: {
            trigger: element,
            start: "top 86%",
            once: true,
          },
        })
      })
    }, root)

    return () => context.revert()
  }, [])

  return (
    <div ref={root} id="top" className="site-shell">
      {/* ---------- MENU ---------- */}
      <Menu />

      <main>
        {/* ---------- STORY ---------- */}
        <section id="story" className="story" style={{ marginTop: "52px" }}>
          <h2 className="story-title" data-reveal>
            The Story Behind
            <br />
            Jeya Greens & Co.
          </h2>

          <div className="story-copy">
            <p data-reveal>
              At <strong>Jeya Greens &amp; Co</strong>, Our journey began with a simple yet powerful mission: to
              bring the purest, most authentic gifts of nature directly from the farm to your family's
              table. Inspired by traditional agricultural heritage, we set out to craft coconut and
              food essentials that honor natural goodness without compromise.
            </p>

            <p data-reveal>
              It all began with a simple commitment to purity extracting cold-pressed Virgin
              Coconut Oil the way nature intended, without compromises or chemical shortcuts.
              But as our roots took hold, so did a bigger vision: to bring that same unadulterated
              goodness to every corner of your kitchen.
            </p>

            <p data-reveal>
              We believe that good health starts with honest food. That is why our products remain
              free from artificial additives, preserving the essential antioxidants, healthy medium-
              chain fats, and natural flavors that nature intended. At JEYA GREENS &amp; CO, we
              aren't just making food; we are creating a healthier, higher-quality lifestyle for
              generations to come.
            </p>
          </div>

          <div className="founder" data-reveal>
            <p className="founder-label">Founder</p>

            <img
              src={`${A}/founder.jpeg`}
              alt="Founder of Jeya Greens as a young man"
            />

            <p className="founder-name">
              Ashwin
              <br />
              sivagurunathan
            </p>
          </div>
        </section>

        {/* ---------- MISSION ---------- */}
        <section id="mission" className="mission">
          <h2 className="mission-title" data-reveal>
            Our Mission
          </h2>

          <p className="mission-copy" data-reveal>
            From cold-pressed coconut oil to delicious traditional sweets and healthy essentials, we are committed to maintaining quality at every step while preserving traditional flavours and timeless values.
          </p>
        </section>

        {/* ---------- VISION ---------- */}
        <section id="vision" className="vision">
          <h2 className="vision-title" data-reveal>
            Our Vision
          </h2>

          <p className="vision-copy" data-reveal>
            We aspire to preserve traditional flavours, support quality agricultural practices, and create a diverse range of products that make natural goodness and traditional living a part of everyday life.
          </p>
        </section>
      </main>

      {/* ---------- FOOTER ---------- */}
      <Footer />
    </div>
  )
}
