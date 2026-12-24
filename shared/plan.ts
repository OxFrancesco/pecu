/** The ways to keep apps with no end date. `included` is how many the monthly price covers. Each app beyond that costs `EXTRA_PRICE`. */
export const PLANS = [
  { id: "each", price: "$3.99", cents: 399, included: 0 },
  { id: "three", price: "$9.99", cents: 999, included: 3 },
  { id: "seven", price: "$19.99", cents: 1999, included: 7 }
] as const
export type PlanId = typeof PLANS[number]["id"]
export const planOf = (id: string | null | undefined) => PLANS.find((plan) => plan.id === id) ?? PLANS[2]

/** One app beyond what a plan includes, and every app of the plan that includes none. */
export const EXTRA_PRICE = "$3.99"
export const EXTRA_CENTS = 399

/** What keeping `kept` apps costs a month. Paying by the app, the first one is what starts it. */
export const monthly = (id: PlanId, kept: number): string => {
  const plan = planOf(id)
  const cents = (plan.included === 0 ? 0 : plan.cents) + Math.max(0, kept - plan.included) * EXTRA_CENTS
  return `$${(cents / 100).toFixed(2)}`
}
