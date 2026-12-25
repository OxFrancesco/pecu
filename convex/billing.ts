import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError, v } from "convex/values"
import Stripe from "stripe"
import { COPY } from "../shared/copy"
import { FREE, type PlanId, planOf } from "../shared/plan"
import { components, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, type ActionCtx, httpAction, internalAction, internalMutation, internalQuery } from "./_generated/server"
import { expireAt, keptBy } from "./apps"
import { isPaused, LIFE, NEVER, sorry } from "./lib"
import { limits } from "./limits"
import { report } from "./report"
import { planId } from "./schema"

// The Stripe account also sells other products, and its events reach every product's webhook. Everything Pecu makes there
// carries `app: pecu`, and an event about anything else is let go unread. That is also why this is not the Stripe
// component: it would keep a copy of every customer the account has.
const TAG = "pecu"

const stripe = () => {
  const key = process.env.STRIPE_SECRET_KEY
  if (key === undefined) throw sorry("Paying isn't set up here yet.")
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient() })
}
const site = () => process.env.SITE_URL ?? "http://localhost:5180"
/**
 * The prices on Stripe. The two monthly ones are a line of their own; what an extra app costs is also what each app costs for
 * someone who pays by the app, so that plan is only ever that one line.
 */
const prices = () => ({ three: process.env.STRIPE_PRICE_THREE!, seven: process.env.STRIPE_PRICE_SEVEN!, extra: process.env.STRIPE_PRICE_EXTRA! })
const planIn = (subscription: Stripe.Subscription): PlanId => {
  const { three, extra } = prices()
  const lines = subscription.items.data.map((item) => item.price.id)
  return lines.includes(three) ? "three" : lines.every((price) => price === extra) ? "each" : "seven"
}
const PAYING = new Set(["active", "trialing", "past_due"])

export const user = internalQuery({
  args: { user: v.id("users") },
  returns: v.any(),
  handler: (ctx, args): Promise<Doc<"users"> | null> => ctx.db.get(args.user)
})
export const keptCount = internalMutation({ args: { user: v.id("users") }, returns: v.number(), handler: (ctx, args) => keptBy(ctx, args.user) })
export const setCustomer = internalMutation({
  args: { user: v.id("users"), customer: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.user, { customer: args.customer })
    return null
  }
})
export const mayPay = internalMutation({
  args: { user: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, args) => (await limits.limit(ctx, "manage", { key: args.user })).ok
})

export const mayCheckout = internalMutation({
  args: { user: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, args) => (await limits.limit(ctx, "checkout", { key: args.user })).ok
})

/**
 * What Stripe says about someone's plan, and what follows from it for their apps. `covers` is how many apps it pays for.
 * "nothing" when they just paid for an app that is gone, or for one that is free.
 */
export const setPlan = internalMutation({
  args: { user: v.id("users"), customer: v.string(), subscription: v.string(), paying: v.boolean(), plan: planId, endsAt: v.union(v.number(), v.null()), late: v.boolean(), covers: v.number(), fresh: v.boolean(), giftUntil: v.optional(v.union(v.number(), v.null())), slug: v.union(v.string(), v.null()) },
  returns: v.union(v.literal("set"), v.literal("nothing")),
  handler: async (ctx, { user, customer, subscription, paying, plan, endsAt, late, covers, fresh, giftUntil = null, slug }) => {
    const known = await ctx.db.get(user)
    if (known === null) return "set" as const
    // An older plan that ended says nothing about the one they have now.
    if (!paying && known.subscription !== undefined && known.subscription !== subscription) return "set" as const
    const apps = await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", user)).order("desc").take(300)
    const live = apps.filter((app) => app.expiresAt > Date.now())
    if (paying && known.paying !== true && fresh && plan === "each") {
      const asked = live.find((app) => app.slug === slug)
      if (asked === undefined) return "nothing" as const
      // Another one went while Stripe's page was open, so this one is free after all.
      if (live.filter((app) => app.kept === true && app !== asked).length < FREE) {
        if (asked.kept !== true) await expireAt(ctx, asked, NEVER)
        return "nothing" as const
      }
    }
    await ctx.db.patch(user, { customer, subscription, paying, plan, endsAt, late, giftUntil })
    if (paying && known.paying !== true) {
      // The app they were in when they paid comes first, then the ones that stay already, then the newest.
      const rank = (app: Doc<"apps">) => app.slug === slug ? 0 : app.kept === true ? 1 : 2
      // Paying for one app is about that one. Others that were let go stay let go.
      const first = [...live].sort((a, b) => rank(a) - rank(b)).filter((app) => plan !== "each" || !fresh || rank(app) < 2).slice(0, covers)
      for (const app of first) if (app.kept !== true) await expireAt(ctx, app, NEVER)
    }
    // Without a plan the oldest stay for free, and the others a week.
    if (!paying) for (const app of live.filter((one) => one.kept === true).reverse().slice(FREE)) await expireAt(ctx, app, Date.now() + LIFE)
    // A plan that comes back after an unpaid bill may still carry extras for apps it no longer keeps.
    else await ctx.scheduler.runAfter(0, internal.billing.settle, { user })
    return "set" as const
  }
})

/** Before a change to a smaller plan reaches Stripe, so that no app made or kept in between counts on the larger one. */
export const expectPlan = internalMutation({
  args: { user: v.id("users"), plan: planId },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.user, { plan: args.plan })
    return null
  }
})

/**
 * Ends a plan that was just paid for and has nothing to keep. A payment goes back to where it came from, and what was paid from
 * credit becomes credit again. Pecu's live key may not read bills, but every payment names the bill it was for.
 */
const giveBack = async (client: Stripe, plan: Stripe.Subscription) => {
  const customer = typeof plan.customer === "string" ? plan.customer : plan.customer.id
  const bill = typeof plan.latest_invoice === "string" ? plan.latest_invoice : plan.latest_invoice?.id
  const payments = await client.paymentIntents.list({ customer, limit: 20 })
  const payment = payments.data.find((one) => one.status === "succeeded" && bill !== undefined && one.payment_details?.order_reference === bill)
  if (payment === undefined) {
    await client.subscriptions.cancel(plan.id, { prorate: true, invoice_now: true })
    return
  }
  // When this fails the plan stays, so that Stripe's next message tries again.
  await client.refunds.create({ payment_intent: payment.id, metadata: { app: TAG } }, { idempotencyKey: `pecu-back-${payment.id}` }).catch((error) => {
    if (!(error instanceof Stripe.errors.StripeError) || error.code !== "charge_already_refunded") throw error
  })
  await client.subscriptions.cancel(plan.id)
}

/** Until when one of our own codes from scripts/gift-codes.ts pays for the largest plan. It is for no other. */
const giftOf = (plan: Stripe.Subscription): number | null => {
  if (planIn(plan) !== "seven") return null
  for (const one of plan.discounts) {
    if (typeof one === "string") continue
    const coupon = one.source.coupon
    if ((typeof coupon === "string" ? coupon : coupon?.id)?.startsWith("pecu-") === true && one.end !== null) return one.end * 1000
  }
  return null
}

/** A gift needs no card, but whatever costs something does: a bill that can't be paid would end the gift. */
const needsCard = async (client: Stripe, plan: Stripe.Subscription) => {
  if (plan.default_payment_method !== null) return
  const customer = await client.customers.retrieve(typeof plan.customer === "string" ? plan.customer : plan.customer.id)
  if (customer.deleted === true || customer.invoice_settings.default_payment_method === null) throw sorry(COPY.plan.card)
}

/** How many apps a plan pays for on Stripe. */
const coveredBy = (plan: Stripe.Subscription) =>
  planOf(planIn(plan)).included + (plan.items.data.find((item) => item.price.id === prices().extra)?.quantity ?? 0)
/** A first payment is made within a day of starting. One that comes later is for a plan that was already theirs. */
const JUST = 25 * 60 * 60 * 1000

/** `held` when the caller already has this person's plan to itself. */
const readPlan = async (ctx: ActionCtx, client: Stripe, id: string, held = false): Promise<void> => {
  const named = await client.subscriptions.retrieve(id)
  if (named.metadata.app !== TAG || named.metadata.user === undefined) return
  const user = named.metadata.user as Id<"users">
  const read = async () => {
    // The event may be old or out of order, so this asks Stripe for how things are now.
    const plan = await client.subscriptions.retrieve(id, { expand: ["discounts"] })
    const who = await ctx.runQuery(internal.billing.user, { user }) as Doc<"users"> | null
    if (who === null) return
    if (PAYING.has(plan.status) && who.paying === true && who.subscription !== undefined && who.subscription !== plan.id) {
      const first = await client.subscriptions.retrieve(who.subscription)
      if (PAYING.has(first.status)) {
        // Paid twice, from two tabs. The first plan stays, and someone has to give the second payment back.
        await client.subscriptions.cancel(plan.id)
        await report("PaidTwice", { where: "billing" })
        return
      }
    }
    const ends = plan.cancel_at ?? (plan.cancel_at_period_end ? plan.items.data[0]?.current_period_end ?? null : null)
    const told = await ctx.runMutation(internal.billing.setPlan, {
      user,
      customer: typeof plan.customer === "string" ? plan.customer : plan.customer.id,
      subscription: plan.id,
      paying: PAYING.has(plan.status),
      plan: planIn(plan),
      endsAt: ends === null ? null : ends * 1000,
      late: plan.status === "past_due",
      covers: coveredBy(plan),
      fresh: Date.now() - plan.created * 1000 < JUST,
      giftUntil: giftOf(plan),
      slug: plan.metadata.slug ?? null
    })
    // The one app they paid for was deleted while Stripe's page was open, or became free.
    if (told === "nothing") await giveBack(client, plan)
  }
  await (held ? read() : alone(ctx, user, read))
}

const signedIn = async (ctx: ActionCtx) => {
  const id = await getAuthUserId(ctx as never) as Id<"users"> | null
  if (id === null) throw sorry("Sign in first.")
  return id
}

/** Opens Stripe's page to pay for the plan. Gives its address. */
export const checkout = action({
  // Without a plan it is the largest: a page from before there was a choice shows that one.
  args: { slug: v.union(v.string(), v.null()), key: v.string(), plan: v.optional(planId) },
  returns: v.string(),
  handler: async (ctx, { slug, key, plan: wanted = "seven" }): Promise<string> => {
    const id = await signedIn(ctx)
    if (isPaused()) throw sorry(COPY.plan.paused)
    // Paying by the app needs an app to pay for.
    if (wanted === "each" && slug === null) throw sorry("Choose an app to keep first.")
    if (slug !== null && !/^[a-z0-9]{10}$/.test(slug)) throw sorry("Reload the page and try again.")
    if (!await ctx.runMutation(internal.billing.mayCheckout, { user: id })) throw sorry("Slow down a little.")
    // The app they are paying for has to be theirs before the plan looks for what to keep.
    if (slug !== null) {
      const claimed = await ctx.runMutation(internal.apps.claimOne, { slug, key })
      if (claimed !== "theirs") throw sorry(claimed === "gone" ? COPY.plan.appGone : COPY.plan.notYours)
      // A page from before the first ones were free still offers to pay for them.
      if (wanted === "each" && await ctx.runMutation(internal.billing.keptCount, { user: id }) < FREE) throw sorry(COPY.plan.free)
    }
    const client = stripe()
    try {
      return await alone(ctx, id, async () => {
        const who = await ctx.runQuery(internal.billing.user, { user: id }) as Doc<"users"> | null
        if (who?.paying === true) throw sorry("You're already on the plan.")
        let customer = who?.customer
        if (customer === undefined) {
          const email = await ctx.runQuery(components.authEmail.verifiedEmails.getPrimaryEmail, { userId: id }) as { email?: string } | string | null
          const address = typeof email === "string" ? email : email?.email
          customer = (await client.customers.create(
            { ...(address === undefined ? {} : { email: address }), metadata: { app: TAG, user: id } },
            { idempotencyKey: `pecu-customer-${id}` }
          )).id
          await ctx.runMutation(internal.billing.setCustomer, { user: id, customer })
        }
        // Stripe may know about a payment we haven't heard of yet, and a page left open in another tab could be paid too.
        const plans = await client.subscriptions.list({ customer, status: "all", limit: 20 })
        const paid = plans.data.find((plan) => plan.metadata.app === TAG && PAYING.has(plan.status))
        if (paid !== undefined) {
          await readPlan(ctx, client, paid.id, true)
          throw sorry("You're already on the plan.")
        }
        const open = await client.checkout.sessions.list({ customer, status: "open", limit: 20 })
        for (const one of open.data) if (one.metadata?.app === TAG) await client.checkout.sessions.expire(one.id).catch(() => undefined)
        const back = slug === null ? `${site()}/plan` : `${site()}/a/${slug}`
        const metadata = { app: TAG, user: id, ...(slug === null ? {} : { slug }) }
        const session = await client.checkout.sessions.create({
          mode: "subscription",
          customer,
          client_reference_id: id,
          line_items: [{ price: wanted === "each" ? prices().extra : prices()[wanted], quantity: 1 }],
          automatic_tax: { enabled: true },
          billing_address_collection: "required",
          customer_update: { address: "auto", name: "auto" },
          tax_id_collection: { enabled: true },
          allow_promotion_codes: true,
          // A code that makes it free needs no card.
          payment_method_collection: "if_required",
          subscription_data: { metadata },
          metadata,
          // Shorter than what claimOne leaves the app, so it is still there when they pay.
          expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
          success_url: `${back}?paid={CHECKOUT_SESSION_ID}`,
          cancel_url: back
        })
        if (session.url === null) throw sorry("The payment page didn't open. Try again.")
        return session.url
      })
    } catch (error) {
      if (error instanceof Busy) throw sorry(COPY.plan.busy)
      throw error
    }
  }
})

/** Back from paying: reads the plan at once, without waiting for Stripe's own message. */
export const confirm = action({
  args: { session: v.string() },
  returns: v.null(),
  handler: async (ctx, { session: sessionId }) => {
    const id = await signedIn(ctx)
    if (!/^cs_\w+$/.test(sessionId) || !await ctx.runMutation(internal.billing.mayPay, { user: id })) return null
    const client = stripe()
    const session = await client.checkout.sessions.retrieve(sessionId)
    if (session.metadata?.app !== TAG || session.metadata.user !== id || session.subscription === null) return null
    await readPlan(ctx, client, typeof session.subscription === "string" ? session.subscription : session.subscription.id)
    return null
  }
})

/** Stripe's page for the card, the invoices and cancelling. */
export const manage = action({
  args: {},
  returns: v.string(),
  handler: async (ctx): Promise<string> => {
    const id = await signedIn(ctx)
    if (!await ctx.runMutation(internal.billing.mayPay, { user: id })) throw sorry("Slow down a little.")
    const who = await ctx.runQuery(internal.billing.user, { user: id }) as Doc<"users"> | null
    if (who?.customer === undefined) throw sorry("There's no plan to manage yet.")
    return (await stripe().billingPortal.sessions.create({
      customer: who.customer,
      return_url: `${site()}/plan`,
      ...(process.env.STRIPE_PORTAL === undefined ? {} : { configuration: process.env.STRIPE_PORTAL })
    })).url
  }
})

/** How long a job may hold someone's plan without saying it is still at it. Every step on Stripe renews this. */
const HOLD = 45_000

/** Takes the plan, or keeps it when this holder has it already. */
export const hold = internalMutation({
  args: { user: v.id("users"), holder: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.user)
    if (user === null || (user.busy !== undefined && user.busy.holder !== args.holder && user.busy.until > Date.now())) return false
    await ctx.db.patch(user._id, { busy: { holder: args.holder, until: Date.now() + HOLD } })
    return true
  }
})
export const release = internalMutation({
  args: { user: v.id("users"), holder: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get(args.user))?.busy?.holder === args.holder) await ctx.db.patch(args.user, { busy: undefined })
    return null
  }
})

class Busy extends Error {}

/**
 * Runs `work` as the only one touching this person's plan on Stripe. `still` renews the hold and stops the work if someone
 * else took over. Throws `Busy` when others hold it for too long.
 */
const alone = async <A>(ctx: ActionCtx, id: Id<"users">, work: (still: () => Promise<void>) => Promise<A>): Promise<A> => {
  const holder = crypto.randomUUID()
  const take = () => ctx.runMutation(internal.billing.hold, { user: id, holder })
  for (let at = 0; !await take(); at++) {
    if (at > 50) throw new Busy()
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  try {
    return await work(async () => { if (!await take()) throw new Busy() })
  } finally {
    await ctx.runMutation(internal.billing.release, { user: id, holder })
  }
}

/** The lines a plan has on Stripe with this many apps kept. */
const linesFor = (plan: PlanId, kept: number): ReadonlyArray<{ readonly price: string; readonly quantity: number }> => {
  const { three, seven, extra } = prices()
  const more = Math.max(0, kept - planOf(plan).included)
  return [
    ...(plan === "each" ? [] : [{ price: plan === "three" ? three : seven, quantity: 1 }]),
    ...(more === 0 ? [] : [{ price: extra, quantity: more }])
  ]
}
/** What has to change on Stripe to get those lines, in one go. Null when nothing has to. */
const changesTo = (now: Stripe.Subscription, wanted: ReturnType<typeof linesFor>): Array<Stripe.SubscriptionUpdateParams.Item> | null => {
  const left = [...wanted]
  const changes: Array<Stripe.SubscriptionUpdateParams.Item> = []
  for (const item of now.items.data) {
    const at = left.findIndex((line) => line.price === item.price.id)
    const [line] = at < 0 ? [] : left.splice(at, 1)
    if (line === undefined) changes.push({ id: item.id, deleted: true })
    else if (item.quantity !== line.quantity) changes.push({ id: item.id, quantity: line.quantity })
  }
  for (const line of left) changes.push({ price: line.price, quantity: line.quantity })
  return changes.length === 0 ? null : changes
}

/**
 * Makes the plan on Stripe match the apps kept. Every change to those apps ends in a call of this, so the last one always sees
 * how things are. "moving" when they were still changing at the end, "over" when there is no plan any more. Someone who pays by
 * the app and keeps no more than the free ones has nothing left to pay for, so the plan ends there. `asked` when someone waits for the answer.
 */
const matchExtras = (ctx: ActionCtx, id: Id<"users">, asked = false): Promise<"done" | "moving" | "over"> =>
  alone(ctx, id, async (still) => {
    const client = stripe()
    // Again until nothing moved while Stripe was being told.
    for (let round = 0; round < 5; round++) {
      await still()
      const who = await ctx.runQuery(internal.billing.user, { user: id }) as Doc<"users"> | null
      if (who?.subscription === undefined || who.paying !== true) return "over"
      const kept = await ctx.runMutation(internal.billing.keptCount, { user: id })
      const now = await client.subscriptions.retrieve(who.subscription)
      if (!PAYING.has(now.status)) {
        await readPlan(ctx, client, now.id, true)
        return "over"
      }
      // A change that stopped halfway left the smaller plan here.
      if (planIn(now) !== who.plan) await ctx.runMutation(internal.billing.expectPlan, { user: id, plan: planIn(now) })
      const wanted = linesFor(planIn(now), kept)
      if (wanted.length === 0) {
        await still()
        // The last bill comes now, or what extra apps added since the previous one would never be paid.
        await client.subscriptions.cancel(now.id, { prorate: true, invoice_now: true })
        await readPlan(ctx, client, now.id, true)
        return "over"
      }
      // Also when another job has told Stripe already: the app goes back, and the next look takes its price off again.
      if (asked && now.status === "past_due" && kept > planOf(planIn(now)).included) throw sorry(COPY.plan.lateBlocked)
      const items = changesTo(now, wanted)
      if (asked && kept > planOf(planIn(now)).included) await needsCard(client, now)
      if (items === null) return "done"
      await still()
      await client.subscriptions.update(now.id, { items, proration_behavior: "create_prorations" })
    }
    return "moving"
  })

/** Another of the plans, for someone who has one. Their apps stay as they are, and Stripe settles the difference on the next bill. */
export const change = action({
  args: { plan: planId },
  returns: v.null(),
  handler: async (ctx, { plan }) => {
    const id = await signedIn(ctx)
    if (isPaused()) throw sorry(COPY.plan.paused)
    if (!await ctx.runMutation(internal.billing.mayPay, { user: id })) throw sorry("Slow down a little.")
    try {
      await alone(ctx, id, async (still) => {
        const client = stripe()
        const who = await ctx.runQuery(internal.billing.user, { user: id }) as Doc<"users"> | null
        if (who?.subscription === undefined || who.paying !== true) throw sorry(COPY.plan.noPlan)
        const now = await client.subscriptions.retrieve(who.subscription)
        if (!PAYING.has(now.status)) {
          await readPlan(ctx, client, now.id, true)
          throw sorry(COPY.plan.noPlan)
        }
        if (now.status === "past_due") throw sorry(COPY.plan.lateBlocked)
        if (now.cancel_at !== null || now.cancel_at_period_end) throw sorry(COPY.plan.ending)
        if (planIn(now) === plan) throw sorry(COPY.plan.samePlan(COPY.plan.names[plan]))
        const waits = await ctx.runQuery(internal.credits.waitsFor, { user: id, plan }) as number | null
        if (waits !== null) throw sorry(COPY.plan.usedMore(COPY.plan.names[plan], waits))
        await needsCard(client, now)
        if (planOf(plan).included < planOf(planIn(now)).included) await ctx.runMutation(internal.billing.expectPlan, { user: id, plan })
        const wanted = linesFor(plan, await ctx.runMutation(internal.billing.keptCount, { user: id }))
        if (wanted.length === 0) throw sorry(COPY.plan.fewer)
        const items = changesTo(now, wanted)
        await still()
        if (items !== null) await client.subscriptions.update(now.id, { items, proration_behavior: "create_prorations" })
        await readPlan(ctx, client, now.id, true)
      })
    } catch (error) {
      await ctx.scheduler.runAfter(0, internal.billing.settle, { user: id })
      if (error instanceof Busy) throw sorry(COPY.plan.busy)
      throw error
    }
    // An app kept or let go in the meantime is taken in now.
    await ctx.scheduler.runAfter(0, internal.billing.settle, { user: id })
    return null
  }
})

/** Takes away an app's end date. `extra` is their yes to the price of one more than the plan includes. */
export const keep = action({
  args: { slug: v.string(), key: v.string(), extra: v.boolean() },
  returns: v.union(v.literal("kept"), v.literal("signIn"), v.literal("plan"), v.literal("extra")),
  handler: async (ctx, args): Promise<"kept" | "signIn" | "plan" | "extra"> => {
    const answer = await ctx.runMutation(internal.apps.mayKeep, args)
    if (answer.kind === "already") {
      await ctx.scheduler.runAfter(0, internal.billing.settle, { user: answer.user })
      return "kept"
    }
    if (answer.kind === "free") return "kept"
    if (answer.kind !== "kept") return answer.kind
    const settleSoon = () => ctx.scheduler.runAfter(5000, internal.billing.settle, { user: answer.user })
    try {
      const now = await matchExtras(ctx, answer.user, true)
      // The plan ended just now. The app is one of the free ones then, or it has its week again.
      if (now === "over") return await ctx.runQuery(internal.apps.isKept, { slug: args.slug }) ? "kept" : "plan"
      if (now === "moving") await settleSoon()
    } catch (error) {
      await settleSoon()
      await ctx.runMutation(internal.apps.unkeep, { appId: answer.appId, was: answer.was, keptAt: answer.keptAt })
      if (error instanceof Busy) throw sorry(COPY.plan.busy)
      if (error instanceof ConvexError) throw error
      await report("ExtraFailed", { where: "billing" })
      throw sorry("That couldn't be added to your plan. Try again.")
    }
    return "kept"
  }
})

export const settle = internalAction({
  args: { user: v.id("users"), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { user: id, attempt = 0 }) => {
    try {
      if (await matchExtras(ctx, id) === "moving") await ctx.scheduler.runAfter(5000, internal.billing.settle, { user: id })
    } catch {
      // Someone must never go on paying for an app they let go.
      if (attempt < 6) await ctx.scheduler.runAfter(30_000 * 4 ** attempt, internal.billing.settle, { user: id, attempt: attempt + 1 })
      else await report("SettleFailed", { where: "billing" })
    }
    return null
  }
})

export const webhook = httpAction(async (ctx, request) => {
  const signature = request.headers.get("stripe-signature")
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (signature === null || secret === undefined) return new Response("Not found", { status: 404 })
  let event: Stripe.Event
  try {
    event = await Stripe.webhooks.constructEventAsync(await request.text(), signature, secret, undefined, Stripe.createSubtleCryptoProvider())
  } catch {
    return new Response("Bad signature", { status: 400 })
  }
  const subject = event.data.object as { id: string; metadata?: Record<string, string> | null; subscription?: string | { id: string } | null }
  if (subject.metadata?.app !== TAG) return new Response("Not ours")
  const plan = event.type.startsWith("customer.subscription.") ? subject.id
    : event.type === "checkout.session.completed" ? typeof subject.subscription === "string" ? subject.subscription : subject.subscription?.id
    : undefined
  if (plan === undefined) return new Response("Nothing to do")
  try {
    await readPlan(ctx, stripe(), plan)
  } catch {
    await report("StripeEventFailed", { where: "billing", type: event.type })
    return new Response("Try again", { status: 500 })
  }
  return new Response("Done")
})
