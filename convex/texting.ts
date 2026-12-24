import { ConvexError, v } from "convex/values"
import { Effect } from "effect"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import { internalAction } from "./_generated/server"
import { ask } from "./model"
import { photon } from "./photon"
import { report } from "./report"

const DECISION = {
  type: "object",
  additionalProperties: false,
  required: ["action", "text"],
  properties: {
    action: { type: "string", enum: ["make", "change", "reply"] },
    text: { type: "string" }
  }
}

const textOf = (message: unknown): string => {
  const content = (message as { content?: { type?: string; text?: string; parts?: ReadonlyArray<unknown> } }).content
  if (content?.type === "text") return content.text ?? ""
  if (content?.type === "group") return (content.parts ?? []).map((part) => textOf({ content: part })).join("\n")
  return ""
}

const say = (text: string) => ({ type: "text" as const, format: "plain" as const, text })

export const respond = internalAction({
  args: { spaceId: v.string(), turnId: v.string(), messages: v.array(v.any()), carried: v.array(v.any()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { spaceId, turnId } = args
    const reply = async (text: string) => {
      await photon.sendMessage(ctx, { spaceId, turnId, content: say(text) })
      await photon.completeTurn(ctx, args)
    }
    // A WhatsApp Business number has no read receipts.
    if (!args.messages.some((message) => message.platform === "whatsapp_business")) await photon.markMessageRead(ctx, args)
    const said = [...args.carried, ...args.messages].map(textOf).filter((text) => text.trim() !== "").join("\n").slice(0, 4000)
    if (said === "") {
      await reply(COPY.text.onlyText)
      return null
    }
    // Over the limit it stays quiet: an answer to every text would be a cost too.
    if (!await ctx.runMutation(internal.apps.mayText, { spaceId })) {
      await photon.completeTurn(ctx, args)
      return null
    }
    try {
      const latest = await ctx.runQuery(internal.apps.latestInSpace, { spaceId })
      const answer = await Effect.runPromise(ask([
        {
          role: "system",
          content: `You are Pecu. People text you what they need and you make a small shared app for it, which disappears after a week. Decide what this text asks for.
- "make": they want a new app. "text" is their request, complete and in their words.
- "change": they want something different in their current app. "text" is that change, in their words.
- "reply": anything else, such as a greeting or a question. "text" is a short answer in their language, plain and friendly, one or two sentences, no emoji.
${latest === null ? "They have no current app, so never answer \"change\"." : `Their current app is "${latest.title}", made for: ${latest.request}\nIts link: ${process.env.SITE_URL ?? process.env.CONVEX_SITE_URL}/a/${latest.slug}`}`
        },
        { role: "user", content: said }
      ], { maxTokens: 2000, schema: DECISION }))
      if (await photon.isCancelled(ctx, args)) return null
      const { action, text } = JSON.parse(answer) as { action: "make" | "change" | "reply"; text: string }
      if (action === "reply") await reply(text)
      else if (action === "change" && latest !== null) {
        if (latest.busy) await reply(COPY.text.busy)
        else {
          await ctx.runMutation(internal.apps.changeFromText, { appId: latest.appId, text })
          await reply(COPY.text.changing)
        }
      } else {
        await ctx.runMutation(internal.apps.makeFromText, { spaceId, request: text })
        await reply(COPY.text.started)
      }
    } catch (error) {
      if (error instanceof ConvexError && typeof error.data === "string") await reply(error.data)
      else {
        await report("TextingFailed", { where: "texting", reason: error instanceof Error ? error.name : "unknown" })
        await reply(COPY.text.failed)
      }
    }
    return null
  }
})

export const announce = internalAction({
  args: { appId: v.id("apps"), first: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { appId, first }) => {
    const app = await ctx.runQuery(internal.apps.publicApp, { appId })
    if (app === null || app.spaceId === null) return null
    const text = first ? COPY.text.ready(app.title, `${process.env.SITE_URL ?? process.env.CONVEX_SITE_URL}/a/${app.slug}`) : COPY.text.changed(app.title)
    await photon.sendMessage(ctx, { spaceId: app.spaceId, content: say(text) })
    return null
  }
})

export const apologize = internalAction({
  args: { spaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId }) => {
    await photon.sendMessage(ctx, { spaceId, content: say(COPY.text.failed) })
    return null
  }
})
