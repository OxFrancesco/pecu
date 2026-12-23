/**
 * The live line between the phones that have an app open. A phone that is put away hangs up, so the game never waits for
 * one nobody looks at, and comes back when it is picked up again.
 */
export const openLive = (options: {
  readonly ticket: () => Promise<{ readonly url: string } | null>
  readonly onMessage: (message: { readonly t: "offline" } | { readonly t: "online"; readonly list: unknown; readonly self: string } | { readonly t: "heard"; readonly from: string; readonly data: unknown }) => void
}) => {
  let socket: WebSocket | null = null
  let closed = false
  let opening = false
  let misses = 0
  /** The same person opened it on too many phones, and this one had to make room. It comes back when someone looks at it again. */
  let replaced = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const open = async () => {
    if (closed || opening || socket !== null || document.hidden) return
    opening = true
    const ticket = await options.ticket().catch(() => null)
    opening = false
    if (closed || document.hidden) return
    if (ticket === null) return again()
    const made = new WebSocket(ticket.url)
    socket = made
    made.addEventListener("message", (event) => {
      misses = 0
      try {
        options.onMessage(JSON.parse(String(event.data)))
      } catch {
        // Not for us.
      }
    })
    made.addEventListener("close", (event) => {
      if (socket !== made) return
      socket = null
      options.onMessage({ t: "offline" })
      replaced = event.code === 4001
      again()
    })
  }
  const again = () => {
    clearTimeout(timer)
    if (closed || replaced || document.hidden) return
    timer = setTimeout(() => void open(), Math.min(15_000, 500 * 2 ** misses++) * (0.7 + Math.random() * 0.6))
  }
  const hangUp = () => {
    const old = socket
    socket = null
    old?.close()
    if (old !== null && !closed) options.onMessage({ t: "offline" })
  }
  const turned = () => {
    if (document.hidden) return hangUp()
    replaced = false
    void open()
  }
  document.addEventListener("visibilitychange", turned)
  void open()
  return {
    cast: (data: unknown, to: string | undefined) => {
      if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 60_000) return
      let text
      try {
        text = JSON.stringify({ t: "cast", data, ...(to === undefined ? {} : { to }) })
      } catch {
        // The app is not ours, and what it wants to say can't be said.
        return
      }
      if (text.length <= 20_000) socket.send(text)
    },
    close: () => {
      closed = true
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", turned)
      hangUp()
    }
  }
}
