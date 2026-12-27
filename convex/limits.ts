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
  // Before a template is listed the model reads all of its code.
  templatePerPerson: { kind: "token bucket", rate: 10, period: RATE_HOUR, capacity: 6 },
  templateDayPerPerson: { kind: "fixed window", rate: 20, period: RATE_DAY },
  // Only those that are to be listed.
  templateEveryone: { kind: "fixed window", rate: 200, period: RATE_DAY },
  // A copy costs nothing at the model, only its room in the database.
  copyPerPerson: { kind: "token bucket", rate: 20, period: RATE_HOUR, capacity: 10 },
  // For people without an account, who can have any number of keys. It fills up again by the hour, so nobody can use up the day.
  copyStrangers: { kind: "token bucket", rate: 500, period: RATE_HOUR, capacity: 1000 },
  reportPerPerson: { kind: "token bucket", rate: 10, period: RATE_HOUR, capacity: 10 },
  join: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 60 },
  // Reading a link costs a credit at Firecrawl and a little at the model.
  linkPerPerson: { kind: "token bucket", rate: 20, period: RATE_HOUR, capacity: 10 },
  linkEveryone: { kind: "fixed window", rate: 400, period: RATE_DAY },
  // Each search for a place costs a credit at Context.dev, whose plan has 10,000 a month.
  placesPerPerson: { kind: "token bucket", rate: 20, period: RATE_HOUR, capacity: 10 },
  placesEveryone: { kind: "fixed window", rate: Number(process.env.PECU_PLACES_A_DAY ?? 150), period: RATE_DAY },
  placesPerApp: { kind: "fixed window", rate: 40, period: RATE_DAY },
  photo: { kind: "token bucket", rate: 60, period: RATE_HOUR, capacity: 30 },
  // Going there and coming back count as one each.
  connect: { kind: "token bucket", rate: 40, period: RATE_HOUR, capacity: 24 },
  // Requests to people's own accounts. Composio's free plan has 20,000 a month.
  accountPerPerson: { kind: "token bucket", rate: 90, period: RATE_HOUR, capacity: 170 },
  accountDayPerPerson: { kind: "fixed window", rate: 260, period: RATE_DAY },
  sheetFill: { kind: "token bucket", rate: 20, period: RATE_HOUR, capacity: 12 },
  // For all the sheets of one person.
  sheetDay: { kind: "fixed window", rate: 120, period: RATE_DAY },
  accountEveryone: { kind: "fixed window", rate: Number(process.env.PECU_ACCOUNT_CALLS_A_DAY ?? 640), period: RATE_DAY },
  remind: { kind: "token bucket", rate: 20, period: RATE_HOUR, capacity: 10 },
  // Apart from the emails people sign in with, which must not run out because of these.
  remindMailPerPerson: { kind: "token bucket", rate: 4, period: RATE_HOUR, capacity: 3 },
  remindMailPerApp: { kind: "fixed window", rate: 30, period: RATE_DAY },
  remindMailEveryone: { kind: "fixed window", rate: 150, period: RATE_DAY }
})
