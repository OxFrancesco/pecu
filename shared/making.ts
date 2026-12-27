import { CHANGE_FORMAT, CHANGE_RULES, FIX_RULES, NEW_APP_FORMAT } from "./guide"

// How an app is made, in numbers and in what the writer is told. The worker in loop/ reads this. convex/build.ts has the same
// numbers and words of its own for as long as it is the way back.

export const ATTEMPTS = 9
/** How often a model plays an app and sends it back. After that the best version goes out. */
export const PLAYS = 4
/** A change to an app people are using: it was good before, and they are waiting. */
export const CHANGE_PLAYS = 2
export const POLISH_MS = 5 * 60_000
/** All of it together, from the first start. */
export const LIMIT_MS = 8 * 60_000

export const WRITE_TOKENS = 30_000
export const PLAY_TOKENS = 6000

/** Thinking and code together come to about this many characters. */
const USUAL_LENGTH = 42_000

/** How far the first version is, between 0 and 1. */
export const writtenAt = (characters: number): number => 1 - Math.exp(-2.3 * characters / USUAL_LENGTH)

export const firstMessage = (job: { readonly request: string; readonly source: string | null; readonly change: string | null }): string =>
  job.source === null || job.change === null
    ? `${job.request}\n\n${NEW_APP_FORMAT}`
    : `This app is in use. It was made for: ${job.request}\n\nThe current file:\n\n\`\`\`ts\n${job.source}\`\`\`\n\nChange this: ${job.change}\n\n${CHANGE_RULES}\n\n${CHANGE_FORMAT}`

/** Sends a version back. `stage` says who found the problems, and "play" is the two people who tried it. */
export const fixMessage = (found: { readonly stage: string; readonly problems: ReadonlyArray<string>; readonly plays: number; readonly bad: number }): string => {
  const { bad, plays, problems, stage } = found
  const rewrite = stage === "play" && plays === PLAYS - 1 && bad >= 10
  return `${stage === "play" ? (rewrite ? "Two people tried it and could not use it. Write the whole file again from the start, simpler, without these problems" : "It works, but two people tried it and this has to be better") : "That did not work"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\n${rewrite ? "" : `${FIX_RULES}\n\n`}${CHANGE_FORMAT}`
}
