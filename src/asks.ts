/** What came of something an app asked for. `why` is a sentence for the person, or "" when they changed their mind. */
export type Answer = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly why: string }

// An app waits for its answer while its person looks at a panel. The way back to the app can't be part of a page's state, so it is
// kept here under a number.
let next = 1
const waiting = new Map<number, (answer: Answer) => void>()

export const keepAnswer = (answer: (said: Answer) => void): number => {
  waiting.set(next, answer)
  return next++
}
/** Only the first answer counts. */
export const answerAsk = (id: number, answer: Answer) => {
  waiting.get(id)?.(answer)
  waiting.delete(id)
}
