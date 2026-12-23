import { DAY as RATE_DAY, HOUR as RATE_HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import { components } from "./_generated/api"

// Every app costs real money to write, so there is a cap per person and one for everybody together.
export const limits = new RateLimiter(components.rateLimiter, {
  buildPerPerson: { kind: "token bucket", rate: 12, period: RATE_HOUR, capacity: 6 },
  buildEveryone: { kind: "fixed window", rate: 60, period: RATE_DAY },
  write: { kind: "token bucket", rate: 240, period: MINUTE, capacity: 80 },
  join: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 60 },
  crash: { kind: "token bucket", rate: 5, period: MINUTE, capacity: 5 }
})
