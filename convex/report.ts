/** Sends a backend failure to Sentry with a plain request, so no SDK has to run inside Convex. */
export const report = async (error: unknown, tags: Record<string, string>): Promise<void> => {
  const dsn = process.env.SENTRY_DSN
  console.error(error)
  if (dsn === undefined) return
  const { host, pathname, username } = new URL(dsn)
  const failure = error instanceof Error ? error : new Error(String(error))
  const eventId = crypto.randomUUID().replaceAll("-", "")
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    environment: process.env.POOF_ENV ?? "development",
    server_name: "convex",
    tags,
    exception: { values: [{ type: failure.name, value: failure.message.slice(0, 2000) }] }
  }
  const envelope = [{ event_id: eventId, dsn }, { type: "event" }, event].map((part) => JSON.stringify(part)).join("\n")
  await fetch(`https://${host}/api${pathname}/envelope/?sentry_key=${username}&sentry_version=7`, { method: "POST", body: envelope })
    .catch((failed) => console.error("Sentry could not be reached", failed))
}
