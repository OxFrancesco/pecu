import { httpRouter } from "convex/server"
import { webhook } from "./billing"
import { photon } from "./photon"
import { image, link } from "./preview"

const http = httpRouter()

// Everything here is under /api: POST https://<deployment>.convex.site/api/photon/webhook
photon.registerRoutes(http)
http.route({ path: "/stripe/webhook", method: "POST", handler: webhook })
// What a chat shows for an app's link. The worker in front of pecu.app asks for these.
http.route({ path: "/link", method: "GET", handler: link })
http.route({ pathPrefix: "/card/", method: "GET", handler: image })

export default http
