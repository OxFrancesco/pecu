import { DAY as RATE_DAY, HOUR as RATE_HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import { components } from "./_generated/api"

// Every app costs real money to write, so there is a cap per person and one for everybody together. A person is a device
// key, which anyone can make more of, so the cap for everybody is the one that holds.
export const limits = new RateLimiter(components.rateLimiter, {
  buildPerPerson: { kind: "token bucket", rate: 12, period: RATE_HOUR, capacity: 6 },
  buildEveryone: { kind: "fixed window", rate: 200, period: RATE_DAY },
  // Reading a text also asks the model.
  heardPerPerson: { kind: "token bucket", rate: 120, period: RATE_HOUR, capacity: 40 },
  textPerSpace: { kind: "token bucket", rate: 30, period: RATE_HOUR, capacity: 10 },
  textEveryone: { kind: "fixed window", rate: 600, period: RATE_DAY },
  // Dictation, in KB of sound: about 4 a second, and 32 from a browser that can't make it small. Convex counts what is sent on,
  // and its limit for a month is shared with everything else.
  dictatePerPerson: { kind: "token bucket", rate: 6000, period: RATE_HOUR, capacity: 4200 },
  dictateEveryone: { kind: "fixed window", rate: 20_000, period: RATE_DAY },
  mailPerBox: { kind: "token bucket", rate: 6, period: RATE_HOUR, capacity: 4 },
  mailEveryone: { kind: "fixed window", rate: 500, period: RATE_DAY },
  checkout: { kind: "token bucket", rate: 12, period: RATE_HOUR, capacity: 6 },
  manage: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 10 },
  arrange: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 30 },
  write: { kind: "token bucket", rate: 240, period: MINUTE, capacity: 80 },
  // The two screens on the landing page, where anyone can tap.
  // It fills up again by the minute, so nobody can use it up for the day.
  demoEveryone: { kind: "token bucket", rate: 6000, period: RATE_HOUR, capacity: 2000, shards: 4 },
  live: { kind: "token bucket", rate: 30, period: MINUTE, capacity: 15 },
  join: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 60 }
})
