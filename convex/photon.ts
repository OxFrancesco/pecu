import { PhotonComponent } from "@photon-ai/convex"
import { components, internal } from "./_generated/api"

// People split one request over several texts, so wait two seconds and answer them together.
export const photon: PhotonComponent = new PhotonComponent(components.photon, {
  onTurn: internal.texting.respond,
  mode: "collapse",
  debounceMs: 2000
})
