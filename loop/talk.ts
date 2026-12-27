import type { Context } from "@earendil-works/chord/context"
import type { ImageContent, ModelThinkingLevel, TextContent } from "@earendil-works/pi-ai"
import { AssistantEntry, type ConversationId, configure, defineExtension, type Extension, GenerationTask, hook, section, SubmissionSettled, type TaskRuntime, type Tx, type UserInput } from "@earendil-works/pi-durable"
import { EXAMPLE, GAME_EXAMPLE } from "../shared/example.gen"
import { GUIDE } from "../shared/guide"
import { type Job } from "../shared/loop"
import { LIMIT_MS } from "../shared/making"
import { NAMING } from "../shared/naming"
import { type Look, RULES } from "../shared/playtest"
import { modelOf, reasonOf, type Role } from "./models"
import type { Shelf } from "./shelf"

// The conversations with the model: who they are with, what is said first, and what goes along with each request.

/** What every step of a build can reach. */
export interface Around {
  readonly job: Job
  readonly shelf: Shelf
  /** When the first of them started. It is the same after a restart. */
  readonly began: number
  /** What all of it came to at the model so far, in dollars. */
  readonly cost: () => Promise<number>
}
export const endOf = ({ began, job }: Around): number => Math.min(began + LIMIT_MS, job.until)

type Runtime = TaskRuntime<any, any, any, any>

const system = (name: string, text: () => string): Extension => defineExtension({ name, sections: [section(name, text, { tag: false })] })
export const Writer = system("writer", () => GUIDE(EXAMPLE, GAME_EXAMPLE))
export const Player = system("player", () => RULES)
export const Namer = system("namer", () => NAMING)

/**
 * What it thought stays here, and so do the old pictures: they cost time and say nothing new. In the conversation a picture is
 * only its name on the shelf, so it is fetched just before it goes out.
 */
export const plain = (shelf: Shelf): Extension =>
  defineExtension({
    name: "plain",
    hooks: [hook(GenerationTask, {
      beforeRequest: async ({ messages }) => {
        const newest = messages.findLastIndex((message) => message.role === "user")
        return {
          messages: await Promise.all(messages.map(async (message, at) => {
            if (message.role === "assistant") return { ...message, content: message.content.filter((part) => part.type === "text") }
            if (message.role !== "user" || typeof message.content === "string") return message
            if (at !== newest) return { ...message, content: message.content.filter((part) => part.type === "text") }
            return { ...message, content: await Promise.all(message.content.map(async (part) => part.type === "image" ? { ...part, data: await shelf.get(part.data) ?? "" } : part)) }
          }))
        }
      }
    })]
  })

const THINKING = process.env.PECU_THINKING ?? "low"
const thinking = (role: Role): ModelThinkingLevel => role === "namer" || THINKING === "none" ? "off" : THINKING as ModelThinkingLevel

/** Starts a conversation that belongs to the task, and ends with it. */
export const begin = async (tx: Tx, runtime: Runtime, role: Role, extensions: ReadonlyArray<Extension>): Promise<ConversationId> => {
  const { id } = await tx.createConversation({ ownership: { kind: "task", taskId: runtime.taskId } })
  await configure(tx, id, { model: modelOf(role), thinkingLevel: thinking(role), extensions })
  return id
}

export const take = async (runtime: Runtime, talk: ConversationId, context: Context) => {
  const handle = await runtime.conversation(talk, context)
  if (handle === undefined) throw new Error("The conversation is gone")
  return handle
}

/** Puts the pictures on the shelf and says the rest. */
export const shelve = async (shelf: Shelf, name: string, looks: ReadonlyArray<Look>): Promise<UserInput> =>
  Promise.all(looks.map(async (look, at): Promise<TextContent | ImageContent> => {
    if (typeof look === "string") return { type: "text", text: look }
    await shelf.put(`${name}/${at}`, look.jpeg)
    return { type: "image", mimeType: "image/jpeg", data: `${name}/${at}` }
  }))

export type Answer = { readonly reply: string } | { readonly reason: string } | null

/** What the model said under this key, or why it said nothing. Null when the time was up first. */
export const answer = async (runtime: Runtime, key: string, context: Context): Promise<Answer> => {
  const state = await runtime.readSignal(SubmissionSettled, key, context)
  if (state?.kind !== "value") return null
  const settled = state.value
  if (settled.status === "unanswered") return { reason: settled.reason === "model_error" ? reasonOf(settled.detail) : settled.reason }
  if (settled.type === "write") return null
  let reply = ""
  // Another conversation's entry can only be read in a commit. This one writes nothing.
  await runtime.commit(async (tx) => {
    const said = (await tx.entry(AssistantEntry, settled.answer))?.model?.[0]
    if (said?.role === "assistant") reply = said.content.map((part) => part.type === "text" ? part.text : "").join("")
    return undefined
  }, context)
  return { reply }
}
