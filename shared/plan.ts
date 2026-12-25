/** How many apps everyone keeps with no end date, without paying. */
export const FREE = 3

/** What everyone may spend on making and changing apps in a month, without paying. A credit is a cent at the model: convex/credits.ts. */
export const FREE_CREDITS = 100
/** What each app beyond a plan adds to that. */
export const EXTRA_CREDITS = 100

/**
 * The ways to keep more. `included` is how many apps stay for the monthly price, the free ones counted in. Each app beyond that
 * costs `EXTRA_PRICE`. Paying by the app has no price of its own. The ids are from when the plans kept three and seven.
 */
export const PLANS = [
  { id: "each", price: "$3.99", cents: 0, included: FREE, credits: FREE_CREDITS },
  { id: "three", price: "$9.99", cents: 999, included: FREE + 3, credits: 500 },
  { id: "seven", price: "$19.99", cents: 1999, included: FREE + 7, credits: 1000 }
] as const
export type PlanId = typeof PLANS[number]["id"]
export const planOf = (id: string | null | undefined) => PLANS.find((plan) => plan.id === id) ?? PLANS[2]

/** One app beyond what a plan includes. */
export const EXTRA_PRICE = "$3.99"
export const EXTRA_CENTS = 399

/** What keeping `kept` apps costs a month. With a gift only the apps beyond the plan cost something. */
export const monthly = (id: PlanId, kept: number, gift = false): string => {
  const plan = planOf(id)
  const cents = (gift ? 0 : plan.cents) + Math.max(0, kept - plan.included) * EXTRA_CENTS
  return `$${(cents / 100).toFixed(2)}`
}

/** The credits a month that come with a plan and this many kept apps. Null is no plan. */
export const creditsOf = (id: PlanId | null, kept: number): number => {
  if (id === null) return FREE_CREDITS
  const plan = planOf(id)
  return plan.credits + Math.max(0, kept - plan.included) * EXTRA_CREDITS
}
