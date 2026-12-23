import { httpRouter } from "convex/server"
import { photon } from "./photon"

const http = httpRouter()

// POST https://<deployment>.convex.site/api/photon/webhook
photon.registerRoutes(http)

export default http
