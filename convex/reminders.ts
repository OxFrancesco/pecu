import { v } from "convex/values"
import { readAsk } from "../shared/ask"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { internalAction, internalMutation, mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { DAY, HOUR, liveApp, memberOf, newSlug, sorry, whoIs } from "./lib"
import { limits } from "./limits"
import { boxOf, deliver } from "./mail"
import { photon } from "./photon"
import { enabled, sayWithCard } from "./whatsapp"

// Someone asks to be reminded of something, on WhatsApp or by email, and only ever themselves. They say so from the place it goes to:
// with a message from their own WhatsApp, or by opening a link in their own inbox. Nobody can have Pecu write to anyone else.

/** WhatsApp lets Pecu answer someone for a day after they wrote. A little less, for a phone that is off for a moment. */
const CHAT = DAY - HOUR / 2
/** How long someone has to say where to. */
const PATIENCE = HOUR
const MOST = 20
const FURTHEST = 370 * DAY

const siteUrl = () => process.env.SITE_URL ?? "http://localhost:5180"

/**
 * An app wrote these words, and they go out in Pecu's name, so no inbox may take a part of them for a link: every dot between two
 * letters gets a space after it, in any alphabet. An amount or a time keeps its own.
 */
export const plain = (text: string) =>
  text.normalize("NFKC").replaceAll(/:\/+/g, ": ").replaceAll(/(?<![\d.])\d{1,3}(?:[.\u3002]\d{1,3}){3}(?![\d.])/g, (numbers) => numbers.replaceAll(/[.\u3002]/g, ". "))
    .replaceAll(/(?<=[^\s.\u3002])[.\u3002](?=[^\s.\u3002])/g, (_dot, at: number, whole: string) => /\d/.test(whole[at - 1]!) && /\d/.test(whole[at + 1]!) ? "." : ". ").replaceAll(/\s+/g, " ").trim()

export const ask = mutation({
  args: { slug: v.string(), key: v.string(), text: v.string(), day: v.string(), time: v.string(), at: v.number() },
  returns: v.object({ code: v.string(), chat: v.boolean() }),
  handler: async (ctx, { slug, key, text, day, time, at }) => {
    const wanted = readAsk("remind", { text, day, time })
    const app = await liveApp(ctx, slug)
    const me = app === null ? null : await memberOf(ctx, app, await whoIs(ctx, key))
    if (app === null || me === null) throw sorry("Join first.")
    const words = wanted?._tag === "remind" ? plain(wanted.text) : ""
    // The phone says which moment that is on its own clock. No clock is more than 14 hours off.
    if (words === "" || Math.abs(at - Date.parse(`${day}T${time}:00Z`)) > 15 * HOUR) throw sorry(COPY.connect.failed)
    if (at < Date.now() + 60_000) throw sorry(COPY.remind.past)
    if (at > Date.now() + FURTHEST) throw sorry(COPY.remind.far)
    if (!(await limits.limit(ctx, "remind", { key: me._id })).ok) throw sorry("Slow down a little.")
    const own = await ctx.db.query("reminders").withIndex("by_member", (q) => q.eq("by", me._id)).take(MOST + 20)
    if (own.filter((one) => one.set || one.secret !== undefined).length >= MOST) throw sorry(COPY.remind.many)
    // What they opened before and didn't finish. One with an email on its way can still be turned on there.
    for (const one of own) if (!one.set && one.secret === undefined) await ctx.db.delete(one._id)
    const code = newSlug()
    const id = await ctx.db.insert("reminders", { appId: app._id, by: me._id, text: words, when: `${day} ${time}`, at, code, set: false })
    await ctx.scheduler.runAfter(PATIENCE, internal.reminders.lapse, { id })
    return { code, chat: enabled() && at < Date.now() + CHAT }
  }
})

export const isSet = query({
  args: { code: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { code }) => (await ctx.db.query("reminders").withIndex("by_code", (q) => q.eq("code", code)).unique())?.set === true
})

/** Sends the link that proves an inbox is theirs. */
export const byEmail = mutation({
  args: { code: v.string(), email: v.string() },
  returns: v.null(),
  handler: async (ctx, { code, email: typed }) => {
    const email = typed.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw sorry(COPY.signIn.badEmail)
    const reminder = await ctx.db.query("reminders").withIndex("by_code", (q) => q.eq("code", code)).unique()
    if (reminder === null || reminder.set) throw sorry(COPY.remind.lapsed)
    for (const [name, key] of [["remindMailPerPerson", reminder.by], ["mailPerBox", boxOf(email)], ["remindMailPerApp", reminder.appId], ["remindMailEveryone", "all"]] as const) {
      if (!(await limits.limit(ctx, name, { key })).ok) throw sorry(COPY.remind.noMail)
    }
    const secret = `${newSlug()}${newSlug()}${newSlug()}`
    await ctx.db.patch(reminder._id, { email, secret })
    await ctx.scheduler.runAfter(0, internal.reminders.prove, { email, secret })
    return null
  }
})

export const prove = internalAction({
  args: { email: v.string(), secret: v.string() },
  returns: v.null(),
  handler: async (_ctx, { email, secret }) => {
    await deliver(email, COPY.remind.proveMail, `${siteUrl()}/connected?remind=${secret}`)
    return null
  }
})

const settle = async (ctx: MutationCtx, reminder: Doc<"reminders">, to: { readonly spaceId?: string }) => {
  if (reminder.set) return
  const job = await ctx.scheduler.runAt(reminder.at, internal.reminders.send, { id: reminder._id })
  await ctx.db.patch(reminder._id, { ...to, set: true, job })
}

const provenBy = async (ctx: QueryCtx, secret: string) => {
  const reminder = secret.length < 20 ? null : await ctx.db.query("reminders").withIndex("by_secret", (q) => q.eq("secret", secret)).unique()
  return reminder === null || reminder.at < Date.now() ? null : reminder
}

/** What the link in someone's inbox is about, before they say yes: whoever typed their address may be somebody else. */
export const about = query({
  args: { secret: v.string() },
  returns: v.union(v.null(), v.object({ text: v.string(), when: v.string(), set: v.boolean() })),
  handler: async (ctx, { secret }) => {
    const reminder = await provenBy(ctx, secret)
    return reminder === null ? null : { text: reminder.text, when: reminder.when, set: reminder.set }
  }
})

/** They opened the link in their inbox and said yes. */
export const confirm = mutation({
  args: { secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret }) => {
    const reminder = await provenBy(ctx, secret)
    if (reminder === null) throw sorry(COPY.remind.lapsed)
    await settle(ctx, reminder, {})
    return null
  }
})

/** They sent the code on WhatsApp. Answers what to say back. */
export const fromChat = internalMutation({
  args: { code: v.string(), spaceId: v.string() },
  returns: v.string(),
  handler: async (ctx, { code, spaceId }) => {
    const reminder = await ctx.db.query("reminders").withIndex("by_code", (q) => q.eq("code", code)).unique()
    if (reminder === null || reminder.at < Date.now()) return COPY.remind.lapsed
    // It came late, or was forwarded: by then Pecu may not write to them any more.
    if (reminder.at > Date.now() + CHAT) return COPY.remind.lapsed
    // One that is set stays with whoever set it.
    if (reminder.set) return reminder.spaceId === spaceId ? COPY.remind.set(reminder.text, reminder.when) : COPY.remind.lapsed
    await settle(ctx, reminder, { spaceId })
    return COPY.remind.set(reminder.text, reminder.when)
  }
})

export const lapse = internalMutation({
  args: { id: v.id("reminders") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const reminder = await ctx.db.get(id)
    if (reminder !== null && !reminder.set) await ctx.db.delete(id)
    return null
  }
})

/** Takes a reminder out for sending. After this nothing here knows whose number or address it was. */
export const take = internalMutation({
  args: { id: v.id("reminders") },
  returns: v.any(),
  handler: async (ctx, { id }) => {
    const reminder = await ctx.db.get(id)
    if (reminder === null) return null
    await ctx.db.delete(id)
    const app = await ctx.db.get(reminder.appId)
    // Deleted in the meantime: the link would open nothing.
    return app === null || app.expiresAt <= Date.now() ? null : { ...reminder, title: plain(app.title).slice(0, 60) || "Pecu", slug: app.slug }
  }
})

export const send = internalAction({
  args: { id: v.id("reminders") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const reminder: (Doc<"reminders"> & { title: string; slug: string }) | null = await ctx.runMutation(internal.reminders.take, { id })
    if (reminder === null) return null
    const link = `${siteUrl()}/a/${reminder.slug}`
    if (reminder.spaceId !== undefined) {
      const person = await ctx.runQuery(internal.whatsapp.reach, { spaceId: reminder.spaceId })
      if (person !== null && await sayWithCard(person.handle, { text: reminder.text, button: COPY.text.open, link, picture: null })) return null
      await photon.sendMessage(ctx, { spaceId: reminder.spaceId, content: { type: "text", format: "plain", text: `${reminder.text}\n${link}` } })
    } else if (reminder.email !== undefined) await deliver(reminder.email, COPY.remind.mail(reminder.text, reminder.title), link)
    return null
  }
})

