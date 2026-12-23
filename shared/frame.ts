/** The page a generated app runs in. The site and the tester both use it, so what was tested is what people get. */
export const frameDocument = (options: {
  readonly runtimeJs: string
  readonly runtimeCss: string
  readonly js: string
  readonly css: string
  readonly dark: boolean
}): string => {
  const script = (code: string) => `<script>${code.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--")}</script>`
  const style = (code: string) => `<style>${code.replaceAll("</style", "<\\/style")}</style>`
  // No network at all: the app can only talk to the page around it.
  const policy =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; form-action 'none'; base-uri 'none'"
  return `<!doctype html><html lang="en"${options.dark ? ' class="dark"' : ""}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${style(options.runtimeCss)}${style(options.css)}</head><body><div id="app"></div>${script(options.runtimeJs)}${script(options.js)}</body></html>`
}

export const FRAME_SANDBOX = "allow-scripts allow-forms"
