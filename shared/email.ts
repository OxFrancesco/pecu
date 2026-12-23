/** The words of one email. Every email Pecu sends has the same build: the card, what to do, and the way around it. */
export interface EmailWords {
  readonly subject: string
  /** The grey line an inbox shows after the subject. */
  readonly preview: string
  readonly title: string
  readonly button: string
  readonly note: string
  /** Comes before the bare link, for when the button opens the wrong browser. */
  readonly copy: string
  readonly footer: string
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
const SANS = "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const MONO = "'Geist Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"

/**
 * An email as a Pecu card. Tables and inline styles, because that is what every inbox understands. The card is black in
 * light and dark mode alike, so an inbox that recolours emails at night has nothing to turn unreadable.
 */
export const emailHtml = (words: EmailWords, options: { readonly link: string; readonly site: string }): string => {
  const link = escape(options.link)
  const site = escape(options.site)
  const row = (style: string, inside: string) => `<tr><td style="padding:${style}">${inside}</td></tr>`
  // Inboxes fill the preview with whatever comes next. This keeps the rest of the email out of it.
  const hush = "&#847;&zwnj;&nbsp;".repeat(60)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escape(words.subject)}</title>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){.page{background-color:#111111!important}.quiet{color:#a3a3a3!important}}
@media (max-width:440px){.in{padding-left:22px!important;padding-right:22px!important}}
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:#f2f2f2;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f2f2f2">${escape(words.preview)}${hush}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f2f2f2" style="background-color:#f2f2f2">
<tr><td align="center" style="padding:28px 14px 36px">
<!--[if mso]><table role="presentation" width="400" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#000000" style="max-width:400px;background-color:#000000;border:1px solid #2b2b2b;border-radius:16px;border-collapse:separate;overflow:hidden">
<tr><td style="padding:0;font-size:0;line-height:0"><a href="${site}" style="text-decoration:none"><img src="${site}/mail/walk.gif" width="400" alt="Pecu" style="display:block;width:100%;height:auto;border:0;border-radius:15px 15px 0 0;background-color:#000000;color:#ffffff;font-family:${SANS};font-size:22px;font-weight:600;line-height:64px;text-align:center"></a></td></tr>
<tr><td class="in" style="padding:20px 28px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${row(`0;font-family:${SANS};font-size:24px;line-height:30px;font-weight:600;letter-spacing:-0.02em;color:#ffffff`, escape(words.title))}
${row("20px 0 0", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#ffffff" style="background-color:#ffffff;border-radius:10px"><a href="${link}" style="display:block;padding:14px 20px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:600;color:#000000;text-decoration:none;border-radius:10px">${escape(words.button)}</a></td></tr></table>`)}
${row(`16px 0 0;font-family:${SANS};font-size:14px;line-height:21px;color:#b3b3b3`, escape(words.note))}
${row("24px 0 0", `<div style="border-top:1px solid #2b2b2b;font-size:0;line-height:0">&nbsp;</div>`)}
${row(`20px 0 0;font-family:${SANS};font-size:13px;line-height:19px;color:#b3b3b3`, escape(words.copy))}
${row(`8px 0 0;font-family:${MONO};font-size:12px;line-height:18px;color:#ffffff;word-break:break-all`, `<a href="${link}" style="color:#ffffff;text-decoration:none">${link}</a>`)}
</table>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:400px">
<tr><td align="center" class="quiet" style="padding:20px 20px 0;font-family:${SANS};font-size:13px;line-height:19px;color:#666666">${escape(words.footer)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`
}

/** The same email for an inbox without pictures or styles. */
export const emailText = (words: EmailWords, link: string): string => `${words.title}\n\n${words.button}:\n${link}\n\n${words.note}\n\n${words.footer}\n`
