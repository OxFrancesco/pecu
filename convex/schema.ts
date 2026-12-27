import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export const planId = v.union(v.literal("each"), v.literal("three"), v.literal("seven"))
export const buildStep = v.union(v.literal("writing"), v.literal("testing"), v.literal("fixing"))

/** The visitor's own screen on the landing page, or the other one. */
export const side = v.union(v.literal("mine"), v.literal("theirs"))

/** Accounts elsewhere that people connect: shared/ask.ts. */
export const accountApp = v.union(v.literal("googlecalendar"), v.literal("googledrive"))

export default defineSchema({
  /** Someone who signed in, with a passkey or a link by email. Convex Auth keeps those; this keeps their plan. */
  users: defineTable({
    customer: v.optional(v.string()),
    subscription: v.optional(v.string()),
    paying: v.optional(v.boolean()),
    /** Which one, from shared/plan.ts. */
    plan: v.optional(planId),
    /** The number their paper face is folded from. */
    face: v.optional(v.number()),
    /** Set once they cancel: when the paid time runs out. */
    endsAt: v.optional(v.union(v.number(), v.null())),
    /** Until when a gift code pays for the plan. */
    giftUntil: v.optional(v.union(v.number(), v.null())),
    /** Their last payment failed and Stripe is still trying. */
    late: v.optional(v.boolean()),
    /** The one job that may touch their plan on Stripe right now, and until when. */
    busy: v.optional(v.object({ holder: v.string(), until: v.number() }))
  }).index("by_customer", ["customer"]),

  apps: defineTable({
    slug: v.string(),
    title: v.string(),
    request: v.string(),
    /** SHA-256 of the maker's device key. The key itself is never stored. */
    ownerHash: v.string(),
    /** The maker's account, once they sign in. */
    ownerId: v.optional(v.id("users")),
    status: v.union(v.literal("building"), v.literal("ready"), v.literal("failed")),
    /** Set while a version is being made, the first one or a change. */
    step: v.union(buildStep, v.null()),
    /** Counts builds, so a finished or timed-out one can't touch the next. */
    build: v.optional(v.number()),
    current: v.union(v.id("versions"), v.null()),
    version: v.number(),
    expiresAt: v.number(),
    expireJob: v.optional(v.id("_scheduled_functions")),
    /** True for an app with no end date. Its maker's plan pays for it. */
    kept: v.optional(v.boolean()),
    /**
     * Its maker deleted it, `at` this moment. `expiresAt` is that moment too, so it is gone for everyone, but it stays here for two
     * days for its maker to put back. With what it had: whether it was kept, and how long it had left.
     */
    trashed: v.optional(v.object({ at: v.number(), kept: v.boolean(), left: v.number() })),
    /** When it was last kept, so a failed attempt can only undo itself. */
    keptAt: v.optional(v.number()),
    /** People sign in before they join. On for every new app; its maker can turn it off. */
    guarded: v.optional(v.boolean()),
    /** The name of its card's picture, from shared/art.ts. */
    art: v.optional(v.string()),
    /** The card as an image, for link previews. */
    preview: v.optional(v.id("_storage")),
    /** The template it began as a copy of. That one may be gone by now. */
    basedOn: v.optional(v.id("templates")),
    spaceId: v.optional(v.string())
  }).index("by_slug", ["slug"]).index("by_owner", ["ownerHash"]).index("by_owner_user", ["ownerId", "kept"]).index("by_space", ["spaceId"]),

  /** The order someone dragged their apps into. Apart from `apps`, so moving a card is no news to the people inside one. */
  orders: defineTable({
    /** `user:` and the account's id, or the SHA-256 of a device key. */
    owner: v.string(),
    slugs: v.array(v.string()),
    /** When. An app that isn't in it is either newer than this or was too far down the list. */
    at: v.number()
  }).index("by_owner", ["owner"]),

  /** What someone's apps cost at the model this month, in cents: convex/credits.ts. */
  credits: defineTable({
    /** `user:` and the account's id, the SHA-256 of a device key, or a chat. */
    who: v.string(),
    /** Such as 2026-12, in UTC. What is here from an earlier one counts as nothing. */
    month: v.string(),
    used: v.number(),
    /** How much of a device's was taken along to an account. */
    moved: v.number(),
    running: v.array(v.object({ appId: v.id("apps"), build: v.number(), until: v.number() }))
  }).index("by_who", ["who"]),

  /** How much is in each app. Apart from `apps`, so a new row doesn't send everyone the app's code again. */
  counts: defineTable({
    appId: v.id("apps"),
    rows: v.number(),
    members: v.number()
  }).index("by_app", ["appId"]),

  /** How far the first version is written, from 0 to 1. Apart from `apps` for the same reason: it changes every half second. */
  drafts: defineTable({
    appId: v.id("apps"),
    written: v.number()
  }).index("by_app", ["appId"]),

  versions: defineTable({
    appId: v.id("apps"),
    number: v.number(),
    source: v.string(),
    js: v.string(),
    css: v.string(),
    screenshot: v.union(v.id("_storage"), v.null())
  }).index("by_app", ["appId", "number"]).index("by_screenshot", ["screenshot"]),

  /**
   * Builds that the worker in loop/ has and hasn't said the last word on: convex/loop.ts. That word takes the build out of here and
   * is charged in the same go, so it counts once. It outlives its app, because what was made for a deleted one still cost something.
   */
  jobs: defineTable({
    appId: v.id("apps"),
    changeId: v.union(v.id("changes"), v.null()),
    build: v.number(),
    /** Who pays when the app is gone by then, as in `credits`. */
    who: v.string()
  }).index("by_app_build", ["appId", "build"]),

  /**
   * An app that others can start from: convex/templates.ts. It is a copy of its own, so it stays as it is when the app changes or goes,
   * and it has nothing of the people in that app. What its maker once asked for isn't here either: that can be about someone.
   */
  templates: defineTable({
    slug: v.string(),
    title: v.string(),
    art: v.string(),
    /** What it is for, in its maker's words. */
    about: v.string(),
    /** The name its maker wants to be known by here, or "". */
    maker: v.string(),
    /** All of those together, for searching. */
    words: v.string(),
    /** Nobody's for the ones that come with Pecu. */
    userId: v.optional(v.id("users")),
    /** The app it was made from. */
    fromApp: v.optional(v.id("apps")),
    /** The template that app began as. */
    basedOn: v.optional(v.id("templates")),
    code: v.id("templateCode"),
    /** Still the same as that one when it was made, so it can't be listed. */
    unchanged: v.optional(v.boolean()),
    /** Anyone can find it. Otherwise it takes the link. */
    listed: v.boolean(),
    /** Taken down, by us or because several people reported it. */
    hidden: v.optional(v.boolean()),
    /** How many apps began as it. Only for the order they are shown in. */
    uses: v.number(),
    preview: v.optional(v.id("_storage"))
  }).index("by_slug", ["slug"]).index("by_user", ["userId"]).index("by_app", ["fromApp"]).index("by_listed", ["listed", "uses"])
    .searchIndex("by_words", { searchField: "words", filterFields: ["listed"] }),

  /** Apart from `templates`, so that a list of them doesn't read all their code. Never changed: an update brings a new one. */
  templateCode: defineTable({ source: v.string(), js: v.string(), css: v.string() }),

  /** Who reported a template, once each. Only those of accounts that aren't new count towards taking it down. */
  templateReports: defineTable({ template: v.id("templates"), user: v.id("users"), counts: v.boolean() }).index("by_template", ["template", "user"]),

  /** What the maker asked for and what came of it. */
  changes: defineTable({
    appId: v.id("apps"),
    text: v.string(),
    status: v.union(v.literal("working"), v.literal("done"), v.literal("failed"))
  }).index("by_app", ["appId"]),

  /** The dinner bill on the landing page's two screens, one for each visitor, for an hour. `key` is made for one visit. */
  demos: defineTable({
    key: v.string(),
    picked: v.array(v.boolean()),
    last: v.object({ side, item: v.number(), on: v.boolean() }),
    done: v.object({ mine: v.number(), theirs: v.number() })
  }).index("by_key", ["key"]),

  /** What came in on WhatsApp, by Meta's name for it, for a day: enough to answer it with ticks, an emoji and buttons. No words. */
  heard: defineTable({
    handle: v.string(),
    messageId: v.string(),
    /** The conversation it belongs to at Photon. */
    spaceId: v.optional(v.string()),
    media: v.optional(v.object({ id: v.string(), kind: v.union(v.literal("voice"), v.literal("picture"), v.literal("other")) })),
    used: v.optional(v.boolean())
  }).index("by_message", ["messageId"]).index("by_handle", ["handle"]).index("by_space", ["spaceId"]),

  members: defineTable({
    appId: v.id("apps"),
    /** `user:` and the account's id for someone who signed in, or the SHA-256 of a device key. */
    guestHash: v.string(),
    name: v.string()
  }).index("by_app", ["appId"]).index("by_app_guest", ["appId", "guestHash"]),

  /** What people put into a generated app. `rid` is the row's id inside that app. */
  rows: defineTable({
    appId: v.id("apps"),
    rid: v.string(),
    table: v.string(),
    data: v.any(),
    by: v.id("members"),
    byName: v.string(),
    at: v.number()
  }).index("by_app_rid", ["appId", "rid"]).index("by_app_at", ["appId", "at"]),

  /** Someone's own account elsewhere. The key to it is at Composio, and `account` is only its name there. */
  connections: defineTable({
    userId: v.id("users"),
    app: accountApp,
    account: v.string(),
    /** What only the way back from there carries. */
    secret: v.string(),
    /** False until they are back from signing in there. */
    on: v.boolean()
  }).index("by_user", ["userId"]).index("by_account", ["account"]),

  /** Photos in an app. They go when it does. */
  photos: defineTable({
    appId: v.id("apps"),
    by: v.id("members"),
    file: v.id("_storage")
  }).index("by_app", ["appId"]),

  /** The sheet in its maker's Drive that an app's data goes to. Apart from `apps`, so filling it is no news to anyone inside. */
  sheets: defineTable({
    appId: v.id("apps"),
    userId: v.id("users"),
    spreadsheet: v.string(),
    url: v.string(),
    zone: v.string(),
    /** Its tabs, with how much of each was filled last, so that what is gone since can be emptied. */
    tabs: v.array(v.object({ name: v.string(), rows: v.number(), columns: v.number() })),
    /** It couldn't be filled any more. */
    stopped: v.boolean(),
    /** Until when a filling is on its way or at work. One that broke off is over by itself then. */
    busyUntil: v.number(),
    /** Something changed while it was filled. */
    again: v.boolean(),
    /** How often in a row it went wrong. */
    tries: v.number()
  }).index("by_app", ["appId"]).index("by_user", ["userId"]),

  /** What someone wants to be reminded of. Gone once it is sent, with where it was sent to. */
  reminders: defineTable({
    appId: v.id("apps"),
    by: v.id("members"),
    text: v.string(),
    /** The day and time on their own clock, for reading, and the moment it is. */
    when: v.string(),
    at: v.number(),
    /** What their WhatsApp message carries. */
    code: v.string(),
    /** What only the email to them carries. */
    secret: v.optional(v.string()),
    spaceId: v.optional(v.string()),
    email: v.optional(v.string()),
    /** They said where to, from that place itself. */
    set: v.boolean(),
    job: v.optional(v.id("_scheduled_functions"))
  }).index("by_code", ["code"]).index("by_secret", ["secret"]).index("by_app", ["appId"]).index("by_member", ["by"])
})
