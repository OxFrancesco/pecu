/**
 * Sends a backend failure to Sentry with a plain request, so no SDK has to run inside Convex. `what` and `tags` are ours
 * alone: never pass a message that may hold what someone typed. It never throws.
 */
export const report = async (what: string, tags: Record<string, string>): Promise<void> => {
  console.error(what, tags)
  try {
    const dsn = process.env.SENTRY_DSN
    if (!dsn) return
    const { host, pathname, username } = new URL(dsn)
    const eventId = crypto.randomUUID().replaceAll("-", "")
    const event = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: "javascript",
      environment: process.env.PECU_ENV ?? "development",
      server_name: "convex",
      tags,
      exception: { values: [{ type: what, value: Object.entries(tags).map(([name, value]) => `${name}: ${value}`).join(", ") }] }
    }
    const envelope = [{ event_id: eventId, dsn }, { type: "event" }, event].map((part) => JSON.stringify(part)).join("\n")
    await fetch(`https://${host}/api${pathname}/envelope/?sentry_key=${username}&sentry_version=7`, { method: "POST", body: envelope, signal: AbortSignal.timeout(5000) })
  } catch {
    console.error("Sentry could not be reached")
  }
}
