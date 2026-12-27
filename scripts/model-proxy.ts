// Lets another machine use the model without having the key: OPENROUTER_API_KEY=... bun scripts/model-proxy.ts [port]
// It listens on this machine only, so the other one reaches it through a tunnel: ssh -N -R 127.0.0.1:8790:127.0.0.1:8790 <machine>
// There, PECU_MODEL_HOST=http://127.0.0.1:8790. Nothing but asking the model gets through, and nothing is written down.
const key = process.env.OPENROUTER_API_KEY
if (key === undefined || key === "") throw new Error("OPENROUTER_API_KEY is missing")
const PATH = "/api/v1/chat/completions"

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.argv[2] ?? 8790),
  // A model that thinks may be quiet for longer than the usual ten seconds.
  idleTimeout: 255,
  async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== PATH) return new Response("Not found", { status: 404 })
    const answer = await fetch(`https://openrouter.ai${PATH}`, {
      method: "POST", signal: request.signal, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: await request.arrayBuffer()
    })
    return new Response(answer.body, { status: answer.status, headers: { "content-type": answer.headers.get("content-type") ?? "application/json" } })
  }
})
console.log(`Passing on to the model from port ${server.port}`)
