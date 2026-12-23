import photon from "@photon-ai/convex/convex.config"
import rateLimiter from "@convex-dev/rate-limiter/convex.config"
import staticHosting from "@convex-dev/static-hosting/convex.config"
import { defineApp } from "convex/server"

// The site owns the root, so our own endpoints are under /api.
const app = defineApp({ httpPrefix: "/api" })
app.use(staticHosting, { httpPrefix: "/" })
app.use(rateLimiter)
app.use(photon)

export default app
