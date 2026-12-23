import { v } from "convex/values"
import { internal } from "./_generated/api"
import { httpAction, internalAction } from "./_generated/server"
import { report } from "./report"

/** Has the tester draw the app's card, and keeps the picture for link previews. */
export const draw = internalAction({
  args: { appId: v.id("apps") },
  returns: v.null(),
  handler: async (ctx, { appId }) => {
    const app = await ctx.runQuery(internal.apps.publicApp, { appId })
    if (app === null || app.art === null) return null
    try {
      const answer = await fetch(`${process.env.INSTABOX_BUILDER_URL}/card`, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.PECU_BUILDER_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({ title: app.title, art: app.art })
      })
      if (!answer.ok) throw new Error(`status ${answer.status}`)
      const preview = await ctx.storage.store(await answer.blob())
      await ctx.runMutation(internal.apps.setPreview, { appId, preview })
    } catch {
      // The link still works, with the site's own picture.
      await report("PreviewFailed", { where: "preview" })
    }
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
