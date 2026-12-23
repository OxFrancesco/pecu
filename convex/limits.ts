import { DAY as RATE_DAY, HOUR as RATE_HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter"
import { components } from "./_generated/api"

// Every app costs real money to write, so there is a cap per person and one for everybody together. A person is a device
// key, which anyone can make more of, so the cap for everybody is the one that holds.
export const limits = new RateLimiter(components.rateLimiter, {
  buildPerPerson: { kind: "token bucket", rate: 12, period: RATE_HOUR, capacity: 6 },
  buildEveryone: { kind: "fixed window", rate: 60, period: RATE_DAY },
  // Reading a text also asks the model.
  textPerSpace: { kind: "token bucket", rate: 30, period: RATE_HOUR, capacity: 10 },
  textEveryone: { kind: "fixed window", rate: 600, period: RATE_DAY },
  manage: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 10 },
  write: { kind: "token bucket", rate: 240, period: MINUTE, capacity: 80 },
  join: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 60 }
})
