import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import Stripe from "stripe"
import { INCLUDED_APPS } from "../shared/plan"
import { components, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, type ActionCtx, httpAction, internalAction, internalMutation, internalQuery } from "./_generated/server"
import { expireAt, keptBy } from "./apps"
import { LIFE, NEVER, sorry } from "./lib"
import { limits } from "./limits"
import { report } from "./report"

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

/** What Stripe says about someone's plan, and what follows from it for their apps. */
export const setPlan = internalMutation({
  args: { user: v.id("users"), customer: v.string(), subscription: v.string(), paying: v.boolean(), endsAt: v.union(v.number(), v.null()), slug: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { user, customer, subscription, paying, endsAt, slug }) => {
    const known = await ctx.db.get(user)
    if (known === null) return null
    // An older plan that ended says nothing about the one they have now.
    if (!paying && known.subscription !== undefined && known.subscription !== subscription) return null
    await ctx.db.patch(user, { customer, subscription, paying, endsAt })
    const apps = await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", user)).order("desc").take(300)
    const live = apps.filter((app) => app.expiresAt > Date.now())
    if (paying && known.paying !== true) {
      // The app they were in when they paid comes first, then the newest.
      const first = [...live.filter((app) => app.slug === slug), ...live.filter((app) => app.slug !== slug)]
      for (const app of first.slice(0, INCLUDED_APPS)) if (app.kept !== true) await expireAt(ctx, app, NEVER)
    }
    if (!paying) for (const app of live) if (app.kept === true) await expireAt(ctx, app, Date.now() + LIFE)
    // A plan that comes back after an unpaid bill may still carry extras for apps it no longer keeps.
    else await ctx.scheduler.runAfter(0, internal.billing.settle, { user })
    return null
  }
})

const readPlan = async (ctx: Pick<ActionCtx, "runMutation" | "runQuery">, client: Stripe, id: string) => {
  // The event may be old or out of order, so this asks Stripe for how things are now.
  const plan = await client.subscriptions.retrieve(id)
  if (plan.metadata.app !== TAG || plan.metadata.user === undefined) return
  const who = await ctx.runQuery(internal.billing.user, { user: plan.metadata.user as Id<"users"> }) as Doc<"users"> | null
  if (PAYING.has(plan.status) && who?.paying === true && who.subscription !== undefined && who.subscription !== plan.id) {
    const first = await client.subscriptions.retrieve(who.subscription)
    if (PAYING.has(first.status)) {
      // Paid twice, from two tabs. The first plan stays, and someone has to give the second payment back.
      await client.subscriptions.cancel(plan.id)
      await report("PaidTwice", { where: "billing" })
      return
    }
  }
  const ends = plan.cancel_at ?? (plan.cancel_at_period_end ? plan.items.data[0]?.current_period_end ?? null : null)
  await ctx.runMutation(internal.billing.setPlan, {
    user: plan.metadata.user as Id<"users">,
    customer: typeof plan.customer === "string" ? plan.customer : plan.customer.id,
    subscription: plan.id,
    paying: PAYING.has(plan.status),
    endsAt: ends === null ? null : ends * 1000,
    slug: plan.metadata.slug ?? null
  })
}

const signedIn = async (ctx: ActionCtx) => {
  const id = await getAuthUserId(ctx as never) as Id<"users"> | null
  if (id === null) throw sorry("Sign in first.")
  return id
}

/** Opens Stripe's page to pay for the plan. Gives its address. */
export const checkout = action({
  args: { slug: v.union(v.string(), v.null()) },
  returns: v.string(),
  handler: async (ctx, { slug }): Promise<string> => {
    const id = await signedIn(ctx)
    if (slug !== null && !/^[a-z0-9]{10}$/.test(slug)) throw sorry("Reload the page and try again.")
    if (!await ctx.runMutation(internal.billing.mayCheckout, { user: id })) throw sorry("Slow down a little.")
    const client = stripe()
    const who = await ctx.runQuery(internal.billing.user, { user: id }) as Doc<"users"> | null
    if (who?.paying === true) throw sorry("You're already on the plan.")
    if (who?.customer !== undefined) {
      // Stripe may know about a payment we haven't heard of yet, and a page left open in another tab could be paid too.
      const plans = await client.subscriptions.list({ customer: who.customer, status: "all", limit: 20 })
      const paid = plans.data.find((plan) => plan.metadata.app === TAG && PAYING.has(plan.status))
      if (paid !== undefined) {
        await readPlan(ctx, client, paid.id)
        throw sorry("You're already on the plan.")
      }
      const open = await client.checkout.sessions.list({ customer: who.customer, status: "open", limit: 20 })
      for (const one of open.data) if (one.metadata?.app === TAG) await client.checkout.sessions.expire(one.id).catch(() => undefined)
    }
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
    const back = slug === null ? site() : `${site()}/a/${slug}`
    const metadata = { app: TAG, user: id, ...(slug === null ? {} : { slug }) }
    const session = await client.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: id,
      line_items: [{ price: process.env.STRIPE_PRICE_PLAN!, quantity: 1 }],
      automatic_tax: { enabled: true },
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      tax_id_collection: { enabled: true },
      allow_promotion_codes: true,
      subscription_data: { metadata },
      metadata,
      success_url: `${back}?paid={CHECKOUT_SESSION_ID}`,
      cancel_url: back
    })
    if (session.url === null) throw sorry("The payment page didn't open. Try again.")
    return session.url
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
      return_url: site(),
      ...(process.env.STRIPE_PORTAL === undefined ? {} : { configuration: process.env.STRIPE_PORTAL })
    })).url
  }
})

/** How long one job may hold someone's plan before the next one stops waiting for it. */
const HOLD = 30_000

export const hold = internalMutation({
  args: { user: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.user)
    if (user === null || (user.busyUntil ?? 0) > Date.now()) return false
    await ctx.db.patch(user._id, { busyUntil: Date.now() + HOLD })
    return true
  }
})
export const release = internalMutation({
  args: { user: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (await ctx.db.get(args.user) !== null) await ctx.db.patch(args.user, { busyUntil: 0 })
    return null
  }
})

/**
 * Makes the plan's extras match the apps kept beyond the included ones. Every change to those apps ends in a call of this,
 * and only one runs at a time for each person, so the last one always sees how things are. Safe to run again.
 */
const matchExtras = async (ctx: ActionCtx, id: Id<"users">): Promise<void> => {
  for (let at = 0; !await ctx.runMutation(internal.billing.hold, { user: id }); at++) {
    if (at > 60) throw new Error("Someone else holds this plan")
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  try {
    const client = stripe()
    const price = process.env.STRIPE_PRICE_EXTRA!
    // Again until nothing moved while Stripe was being told.
    for (let round = 0; round < 5; round++) {
      const who = await ctx.runQuery(internal.billing.user, { user: id }) as Doc<"users"> | null
      if (who?.subscription === undefined || who.paying !== true) return
      const wanted = Math.max(0, await ctx.runMutation(internal.billing.keptCount, { user: id }) - INCLUDED_APPS)
      const plan = await client.subscriptions.retrieve(who.subscription)
      const [item, ...spare] = plan.items.data.filter((one) => one.price.id === price)
      if ((item?.quantity ?? 0) === wanted && spare.length === 0) return
      for (const one of spare) await client.subscriptionItems.del(one.id, { proration_behavior: "create_prorations" })
      if (item === undefined) {
        if (wanted > 0) await client.subscriptionItems.create({ subscription: plan.id, price, quantity: wanted, proration_behavior: "create_prorations" })
      } else if (wanted === 0) await client.subscriptionItems.del(item.id, { proration_behavior: "create_prorations" })
      else if (item.quantity !== wanted) await client.subscriptionItems.update(item.id, { quantity: wanted, proration_behavior: "create_prorations" })
    }
  } finally {
    await ctx.runMutation(internal.billing.release, { user: id })
  }
}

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
    if (answer.kind !== "kept") return answer.kind
    try {
      await matchExtras(ctx, answer.user)
    } catch {
      await ctx.runMutation(internal.apps.unkeep, { appId: answer.appId, was: answer.was })
      await ctx.scheduler.runAfter(5000, internal.billing.settle, { user: answer.user })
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
      await matchExtras(ctx, id)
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
