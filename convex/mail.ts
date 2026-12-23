import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import { internalAction, internalMutation } from "./_generated/server"
import { sorry } from "./lib"
import { limits } from "./limits"
import { report } from "./report"

/**
 * Convex Auth calls this in place of the Resend component when someone asks for a sign-in link. Its email says little, so
 * only the link is taken from it and the words are ours.
 */
export const queue = internalMutation({
  args: { options: v.any(), from: v.string(), to: v.union(v.string(), v.array(v.string())), subject: v.string(), text: v.optional(v.string()) },
  returns: v.string(),
  handler: async (ctx, { to, text }): Promise<string> => {
    const link = /https?:\/\/\S+/.exec(text ?? "")?.[0]
    const address = Array.isArray(to) ? to[0] : to
    if (link === undefined || address === undefined) throw new Error("A sign-in email without a link")
    // a.b+c@gmail.com and ab@gmail.com are one inbox.
    const [box = "", host = ""] = address.toLowerCase().split("@")
    const plain = box.replace(/\+.*$/, "")
    const key = `${/^(gmail|googlemail)\.com$/.test(host) ? plain.replaceAll(".", "") : plain}@${host}`
    if (!(await limits.limit(ctx, "mailPerBox", { key })).ok) throw sorry("We've sent a few links there already. Try again in a while, or use a passkey.")
    if (!(await limits.limit(ctx, "mailEveryone")).ok) throw sorry("We can't send more emails today. Use a passkey.")
    return await ctx.scheduler.runAfter(0, internal.mail.send, { to: address, link })
  }
})

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;")

export const send = internalAction({
  args: { to: v.string(), link: v.string() },
  returns: v.null(),
  handler: async (_ctx, { to, link }) => {
    // Set aside for examples and tests. Nobody reads mail there, and a bounce would count against us.
    if (/@example\.(com|org|net)$/i.test(to)) return null
    const { subject, open, small } = COPY.mail
    const html = `<!doctype html><html><body style="margin:0;padding:40px 24px;background:#fff;color:#000;font:16px/1.5 -apple-system,'Segoe UI',Roboto,sans-serif">
<p style="margin:0 0 24px;font-weight:600">Pecu</p>
<p style="margin:0 0 24px"><a href="${escape(link)}" style="display:inline-block;background:#000;color:#fff;text-decoration:none;font-weight:500;padding:12px 20px;border-radius:10px">${escape(open)}</a></p>
<p style="margin:0;color:#666;font-size:14px">${escape(small)}</p></body></html>`
    // The worker in front of pecu.app may send from mail.pecu.app. It takes only what carries this secret.
    for (let attempt = 0; attempt < 3; attempt++) {
      const answer = await fetch(`${process.env.PECU_EDGE_URL ?? "https://pecu.app"}/_mail`, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.PECU_EDGE_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({ to, subject, html, text: `${open}: ${link}\n\n${small}` })
      }).catch(() => null)
      if (answer?.ok === true) return null
      if (answer !== null && answer.status < 500 && answer.status !== 429) {
        await report("MailRefused", { where: "mail", status: String(answer.status) })
        return null
      }
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt))
    }
    await report("MailFailed", { where: "mail" })
    return null
  }
})
