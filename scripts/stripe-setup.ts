// Makes what Pecu sells in a Stripe account, or finds it when it is there already. Safe to run again.
//   STRIPE_SECRET_KEY=... bun scripts/stripe-setup.ts https://<deployment>.convex.site/api/stripe/webhook
// Prints NAME=value lines for the deployment's environment. The webhook's secret is only given when it is first made.
import Stripe from "stripe"
import { EXTRA_CENTS, FREE, PLANS } from "../shared/plan.ts"

const url = process.argv[2]
if (url === undefined || !url.startsWith("https://")) throw new Error("Give the webhook's address")
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const TAG = { app: "pecu" }
/** Software people use over the internet, for themselves. Without it Stripe can't work out the tax and refuses the checkout. */
const TAX_CODE = "txcd_10103000"

const price = async (key: string, name: string, description: string, cents: number): Promise<string> => {
  const found = (await stripe.prices.list({ lookup_keys: [key], active: true })).data[0]
  if (found !== undefined) {
    if (found.unit_amount !== cents) throw new Error(`${key} exists at another price. Archive it in Stripe first.`)
    await stripe.products.update(typeof found.product === "string" ? found.product : found.product.id, { name, description, tax_code: TAX_CODE })
    return found.id
  }
  const product = await stripe.products.create({ name, description, tax_code: TAX_CODE, metadata: TAG })
  return (await stripe.prices.create({
    product: product.id, currency: "usd", unit_amount: cents, recurring: { interval: "month" }, tax_behavior: "exclusive", lookup_key: key, metadata: TAG
  })).id
}

const [, three, seven] = PLANS
const named = (included: number) => [`Pecu, ${included} apps`, `Keeps up to ${included} of your apps with no end date, including your ${FREE} free ones`] as const
const forThree = await price("pecu_three_monthly", ...named(three.included), three.cents)
const forSeven = await price("pecu_seven_monthly", ...named(seven.included), seven.cents)
const extra = await price("pecu_extra_app_monthly", "Pecu extra app", "Keeps one extra app with no end date", EXTRA_CENTS)

const portals = await stripe.billingPortal.configurations.list({ limit: 100, active: true })
const portal = portals.data.find((one) => one.metadata?.app === TAG.app) ?? await stripe.billingPortal.configurations.create({
  business_profile: { headline: "Pecu" },
  features: {
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    customer_update: { enabled: true, allowed_updates: ["email", "address", "name", "tax_id"] },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    subscription_update: { enabled: false }
  },
  metadata: TAG
})

const lines = [`STRIPE_PRICE_THREE=${forThree}`, `STRIPE_PRICE_SEVEN=${forSeven}`, `STRIPE_PRICE_EXTRA=${extra}`, `STRIPE_PORTAL=${portal.id}`]
const hooks = await stripe.webhookEndpoints.list({ limit: 100 })
if (hooks.data.some((one) => one.url === url)) console.error("The webhook is there already, so its secret stays as it is.")
else {
  const hook = await stripe.webhookEndpoints.create({
    url,
    description: "Pecu",
    metadata: TAG,
    enabled_events: ["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"]
  })
  lines.push(`STRIPE_WEBHOOK_SECRET=${hook.secret}`)
}
console.log(lines.join("\n"))
