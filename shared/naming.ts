import { ART_NAMES, artOf } from "./art"

// A new app's name and picture: what the model is told, and what its answer comes to.
export const NAME = {
  type: "object",
  additionalProperties: false,
  required: ["title", "picture"],
  properties: { title: { type: "string" }, picture: { type: "string" } }
}

export const NAMING = `Someone wants a small app for their group. Give it a name and a picture.
"title": one to four words in sentence case, in the language of the request. Name the thing itself, such as "Friday padel" or "Cabin packing list". No "app", no "tracker", no exclamation marks.
"picture": the one from this list that fits best, copied exactly: ${ART_NAMES.join(", ")}.
Answer as JSON.`

export const NAME_TOKENS = 120
export const NAME_SECONDS = 12

export const askName = (request: string): string => request.slice(0, 2000)

/** Null when it gave none. It throws when the reply isn't JSON. */
export const readName = (reply: string): { readonly title: string; readonly art: string } | null => {
  const answer = JSON.parse(reply) as { title?: unknown; picture?: unknown }
  const title = String(answer.title ?? "").trim().replace(/[.!]+$/, "").slice(0, 60)
  return title === "" ? null : { title, art: artOf(String(answer.picture ?? "")) ?? "package" }
}
