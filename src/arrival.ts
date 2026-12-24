import { type PlanId, PLANS } from "../shared/plan.ts"

/** The payment's own number, taken out of the address so a reload doesn't ask again. */
export const takePayment = (): string | null => {
  const url = new URL(globalThis.location.href)
  const session = url.searchParams.get("paid")
  if (session === null) return null
  url.searchParams.delete("paid")
  history.replaceState(history.state, "", url)
  return session
}

// Someone who chose a plan and signed in by email finds it chosen when they are back.
let chosen: PlanId | null = null
export const chooseNext = (plan: string | null) => {
  chosen = PLANS.find(({ id }) => id === plan && id !== "each")?.id ?? null
}
export const takeChosen = (): PlanId | null => {
  const plan = chosen
  chosen = null
  return plan
}

// Someone who left an app's page to open the link in their email joins it as soon as they are back.
let next: string | null = null

export const joinNext = (slug: string) => {
  next = slug
}
/** True once, for the app they were joining. */
export const takeJoin = (slug: string): boolean => {
  const mine = next === slug
  if (mine) next = null
  return mine
}
