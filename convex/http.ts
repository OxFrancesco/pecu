import { httpRouter } from "convex/server"
import { webhook } from "./billing"
import { hear } from "./loop"
import { photon } from "./photon"
import { image, link } from "./preview"
import { webhook as whatsapp } from "./whatsapp"

const http = httpRouter()

// Everything here is under /api: POST https://<deployment>.convex.site/api/photon/webhook
photon.registerRoutes(http)
http.route({ path: "/stripe/webhook", method: "POST", handler: webhook })
// Meta checks this address with a GET and then posts to it.
http.route({ path: "/whatsapp/webhook", method: "GET", handler: whatsapp })
http.route({ path: "/whatsapp/webhook", method: "POST", handler: whatsapp })
// The worker that makes apps says here how far it is.
http.route({ path: "/loop", method: "POST", handler: hear })
// What a chat shows for an app's link. The worker in front of pecu.app asks for these.
http.route({ path: "/link", method: "GET", handler: link })
http.route({ pathPrefix: "/card/", method: "GET", handler: image })

export default http
