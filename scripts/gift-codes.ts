// Makes codes that give the largest plan free for a year. Each works once.
//   STRIPE_SECRET_KEY=... bun scripts/gift-codes.ts <name> <how many>
// Prints the codes. They are worth money, so they never go into the repo.
import Stripe from "stripe"

const [name, many] = [process.argv[2] ?? "", Number(process.argv[3])]
if (!/^[A-Z]{3,12}$/.test(name) || !(many >= 1 && many <= 50)) throw new Error("Give a name in capitals and a number up to 50")
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const plan = (await stripe.prices.list({ lookup_keys: ["pecu_seven_monthly"], active: true })).data[0]
if (plan === undefined) throw new Error("The plan isn't in this Stripe account")
const product = typeof plan.product === "string" ? plan.product : plan.product.id

const id = `pecu-${name.toLowerCase()}-year`
const coupon = await stripe.coupons.retrieve(id).catch(() => stripe.coupons.create({
  id, name: "Pecu, one year free", percent_off: 100, duration: "repeating", duration_in_months: 12, applies_to: { products: [product] }, metadata: { app: "pecu" }
}))
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
const made = (await stripe.promotionCodes.list({ coupon: coupon.id, active: true, limit: 100 })).data.map((one) => one.code)
for (let n = made.length; n < many; n++) {
  const end = Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => LETTERS[byte % LETTERS.length]).join("")
  made.push((await stripe.promotionCodes.create({ promotion: { type: "coupon", coupon: coupon.id }, code: `${name}-${end}`, max_redemptions: 1, metadata: { app: "pecu" } })).code)
}
console.log(made.join("\n"))
