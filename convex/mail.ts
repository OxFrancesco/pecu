import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { emailHtml, emailText, type EmailWords } from "../shared/email"
import { internal } from "./_generated/api"
import { internalAction, internalMutation } from "./_generated/server"
import { sorry } from "./lib"
import { limits } from "./limits"
import { report } from "./report"

/** a.b+c@gmail.com and ab@gmail.com are one inbox. */
export const boxOf = (address: string): string => {
  const [box = "", host = ""] = address.toLowerCase().split("@")
  const plain = box.replace(/\+.*$/, "")
  return `${/^(gmail|googlemail)\.com$/.test(host) ? plain.replaceAll(".", "") : plain}@${host}`
}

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
    if (!(await limits.limit(ctx, "mailPerBox", { key: boxOf(address) })).ok) throw sorry("We've sent a few links there already. Try again in a while, or use a passkey.")
    if (!(await limits.limit(ctx, "mailEveryone")).ok) throw sorry("We can't send more emails today. Use a passkey.")
    return await ctx.scheduler.runAfter(0, internal.mail.send, { to: address, link })
  }
})

export const send = internalAction({
  args: { to: v.string(), link: v.string() },
  returns: v.null(),
  handler: async (_ctx, { to, link }) => {
    await deliver(to, COPY.mail, link)
    return null
  }
})

/** One email, in the same build as all of them. It never throws. */
export const deliver = async (to: string, words: EmailWords, link: string): Promise<void> => {
    // Set aside for examples and tests. Nobody reads mail there, and a bounce would count against us.
    if (/@example\.(com|org|net)$/i.test(to)) return
    const site = process.env.PECU_EDGE_URL ?? "https://pecu.app"
    const html = emailHtml(words, { link, site })
    // The worker in front of pecu.app may send as hello@pecu.app. It takes only what carries this secret.
    for (let attempt = 0; attempt < 3; attempt++) {
      const answer = await fetch(`${site}/_mail`, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.PECU_EDGE_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({ to, subject: words.subject, html, text: emailText(words, link) })
      }).catch(() => null)
      if (answer?.ok === true) return
      if (answer !== null && answer.status < 500 && answer.status !== 429) {
        await report("MailRefused", { where: "mail", status: String(answer.status) })
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt))
    }
    await report("MailFailed", { where: "mail" })
}
