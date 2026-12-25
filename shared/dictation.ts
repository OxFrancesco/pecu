/** How long someone can talk at once, in seconds. */
export const LONGEST_TALK = 120
/** The biggest recording there can be, in bytes: that long as 16 kHz WAV. Most browsers send a tenth of it. */
export const MOST_SOUND = LONGEST_TALK * 32_000 + 64_000
/** What a request for an app can hold. */
export const LONGEST_REQUEST = 4000
