import authEmail from "@convex-dev/auth/components/email/convex.config.js"
import authPasskey from "@convex-dev/auth/components/passkey/convex.config.js"
import authUsername from "@convex-dev/auth/components/username/convex.config.js"
import auth from "@convex-dev/auth/convex.config.js"
import rateLimiter from "@convex-dev/rate-limiter/convex.config"
import staticHosting from "@convex-dev/static-hosting/convex.config"
import photon from "@photon-ai/convex/convex.config"
import { defineApp } from "convex/server"

// The site owns the root, so our own endpoints are under /api.
const app = defineApp({ httpPrefix: "/api" })
app.use(staticHosting, { httpPrefix: "/" })
app.use(rateLimiter)
app.use(photon)
app.use(auth)
app.use(authPasskey)
app.use(authUsername)
app.use(authEmail)

export default app
