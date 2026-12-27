import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { type ActionCtx, httpAction, internalAction } from "./_generated/server"
import { report } from "./report"

/** Has the tester draw a card. Null when it couldn't: the link still works, with the site's own picture. */
const cardOf = async (ctx: ActionCtx, app: { readonly title: string; readonly art: string }): Promise<Id<"_storage"> | null> => {
  try {
    const answer = await fetch(`${process.env.INSTABOX_BUILDER_URL}/card`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.PECU_BUILDER_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ title: app.title, art: app.art })
    })
    if (!answer.ok) throw new Error(`status ${answer.status}`)
    return await ctx.storage.store(await answer.blob())
  } catch {
    await report("PreviewFailed", { where: "preview" })
    return null
  }
}

/** Draws the app's card and keeps the picture for link previews. */
export const draw = internalAction({
  args: { appId: v.id("apps") },
  returns: v.null(),
  handler: async (ctx, { appId }) => {
    const app = await ctx.runQuery(internal.apps.publicApp, { appId })
    const preview = app === null || app.art === null ? null : await cardOf(ctx, { title: app.title, art: app.art })
    if (preview !== null) await ctx.runMutation(internal.apps.setPreview, { appId, preview })
    return null
  }
})

/** The same for a template. */
export const drawTemplate = internalAction({
  args: { id: v.id("templates"), title: v.string(), art: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, title, art }) => {
    const preview = await cardOf(ctx, { title, art })
    if (preview !== null) await ctx.runMutation(internal.templates.setPreview, { id, title, preview })
    return null
  }
})

const SLUG = /^[a-z0-9]{10}$/

export const link = httpAction(async (ctx, request) => {
  const slug = new URL(request.url).searchParams.get("slug") ?? ""
  const app = SLUG.test(slug) ? await ctx.runQuery(internal.apps.forLink, { slug }) : null
  return Response.json({ title: app?.title ?? null, image: app !== null && app.preview !== null }, { headers: { "cache-control": "no-store" } })
})

export const image = httpAction(async (ctx, request) => {
  const slug = /\/card\/([a-z0-9]{10})$/.exec(new URL(request.url).pathname)?.[1]
  const app = slug === undefined ? null : await ctx.runQuery(internal.apps.forLink, { slug })
  const file = app === null || app.preview === null ? null : await ctx.storage.get(app.preview)
  if (file === null) return new Response("Not found", { status: 404 })
  return new Response(file, { headers: { "content-type": "image/png", "cache-control": "public, max-age=300" } })
})
