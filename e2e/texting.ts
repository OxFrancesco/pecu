// Sends the backend a signed text message, as Photon does. Photon can't deliver the replies to a made-up conversation, so
// this checks what the backend decides and makes. The signing secret comes in on stdin.
const secret = (await Bun.stdin.text()).trim()
const site = process.env.SITE!
const platform = process.env.PLATFORM ?? "whatsapp_business"
const run = async (fn: string, args: object) => {
  const child = Bun.spawn(["bunx", "convex", "run", fn, JSON.stringify(args)], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.slice(0, 500))
  return text.trim() === "" ? null : JSON.parse(text)
}
const id = (kind: string) => `pho_${kind}_01${Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => "0123456789abcdefghjkmnpqrstvwxyz"[byte % 32]).join("")}`
const spaceId = id("spc")
const send = async (text: string) => {
  const now = new Date().toISOString()
  const person = { id: id("usr"), kind: "human", platform, handle: "+14155550123", details: {}, metadata: {}, createdAt: now, updatedAt: now }
  const agent = { ...person, id: id("usr"), kind: "agent", handle: "+14155550188" }
  const body = JSON.stringify({
    id: id("evt"), object: "event", type: "message.received", apiVersion: "2026-07-01", createdAt: now, projectId: process.env.PHOTON_PROJECT ?? "pho_prj_test",
    data: { object: {
      id: id("msg"), platform, status: "received", direction: "received", createdAt: now, updatedAt: now,
      content: { type: "text", format: "plain", text }, sentBy: person, receivedBy: agent,
      space: { id: spaceId, kind: "direct", platform, participantIds: [person.id, agent.id], createdAt: now, updatedAt: now }
    } }
  })
  const messageId = id("evt")
  const at = String(Math.floor(Date.now() / 1000))
  const key = await crypto.subtle.importKey("raw", Buffer.from(secret.replace(/^whsec_/, ""), "base64"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const signature = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${messageId}.${at}.${body}`))).toString("base64")
  const response = await fetch(`${site}/api/photon/webhook`, {
    method: "POST", body, headers: { "content-type": "application/json", "webhook-id": messageId, "webhook-timestamp": at, "webhook-signature": `v1,${signature}` }
  })
  console.log(`"${text}" answered ${response.status} ${(await response.text()).slice(0, 200)}`)
}
const latest = () => run("apps:latestInSpace", { spaceId }) as Promise<{ title: string; slug: string; busy: boolean } | null>

await send("hey what can you do?")
await Bun.sleep(9000)
console.log("after a greeting, apps made:", await latest() === null ? "none" : "one")
await send("we're 5 at a cabin, need a list of who cooks which night")
for (let at = 0; at < 6 && await latest() === null; at++) await Bun.sleep(2000)
const made = await latest()
console.log("after a request:", made === null ? "nothing was made" : `made ${site}/a/${made.slug}, busy ${made.busy}`)
