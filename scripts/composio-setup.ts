// Makes the ways people sign in to their accounts, once for each Composio project: COMPOSIO_API_KEY=... bun scripts/composio-setup.ts
// Each asks for as little as it can. Composio's own defaults want all of someone's Drive.
const GOOGLE = "https://www.googleapis.com/auth"
const wanted = [
  ["COMPOSIO_CALENDAR", "googlecalendar", [`${GOOGLE}/calendar.events`]],
  ["COMPOSIO_DRIVE", "googlesheets", [`${GOOGLE}/drive.file`]],
  ["COMPOSIO_SPLITWISE", "splitwise", []]
] as const
for (const [name, toolkit, scopes] of wanted) {
  const answer = await fetch("https://backend.composio.dev/api/v3.1/auth_configs", {
    method: "POST",
    headers: { "x-api-key": process.env.COMPOSIO_API_KEY!, "content-type": "application/json" },
    body: JSON.stringify({ toolkit: { slug: toolkit }, auth_config: { type: "use_composio_managed_auth", name: `pecu ${toolkit}`, ...(scopes.length === 0 ? {} : { credentials: { scopes } }) } })
  })
  const made = await answer.json() as { auth_config?: { id: string }; error?: { message?: string } }
  console.log(made.auth_config === undefined ? `${toolkit}: ${made.error?.message ?? answer.status}` : `${name}=${made.auth_config.id}`)
}
export {}
