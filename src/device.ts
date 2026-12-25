// This device's key. It proves which apps were made here and which guest this is. Only its hash reaches the database.
const read = (name: string): string | null => {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}
/** The last pictures shown here, newest first, so the next visit draws them without asking for them. About 8 KB each. */
let kept: ReadonlyArray<readonly [name: string, bytes: string]> | null = null
/** They signed out and the page is about to load again. What still comes in for them is not kept. */
let left = false
const put = (name: string, value: string): boolean => {
  try {
    localStorage.setItem(name, value)
    return true
  } catch {
    // A private window without storage: the key lasts as long as the page. Or it is full.
    return false
  }
}
const save = (name: string, value: string) => {
  if (put(name, value)) return
  forgetPictures()
  put(name, value)
}
/** The only big thing in there, and they can be fetched again. */
export const forgetPictures = () => {
  kept = []
  forget("pecu.pictures")
}
const forget = (name: string) => {
  try {
    localStorage.removeItem(name)
  } catch {
    // Nothing was kept.
  }
}

const random = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("")

const known = read("pecu.key")
export const deviceKey: string = known ?? random(32)
if (known === null) save("pecu.key", deviceKey)
/**
 * The next person to use this device is not its last one. The key stays: it opens nothing that belongs to an account, and
 * an app nobody has claimed yet would be lost with it.
 */
export const forgetDevice = () => {
  left = true
  kept = []
  ;["pecu.name", "pecu.passkey", "pecu.link", "pecu.back", "pecu.pictures", "pecu.mine", "pecu.face", "pecu.plan", "pecu.account"].forEach(forget)
}

export const rememberedName = (): string => read("pecu.name") ?? ""
export const rememberName = (name: string) => save("pecu.name", name)

/** The name this device's passkey is saved under. People see it only in their device's own list of passkeys. */
export const passkeyName = (): string | null => read("pecu.passkey")
export const rememberPasskeyName = (name: string) => save("pecu.passkey", name)
/** Two people can both be called Marta, so the name gets a few letters of its own. */
export const newPasskeyName = (name: string): string => `${name.trim().replace(/\s+/g, " ").slice(0, 24) || "Pecu"} ${random(2)}`

/** What this browser has to show together with the link from its email. */
export const linkSecret = (): string | null => read("pecu.link")
export const keepLinkSecret = (secret: string | null) => secret === null ? forget("pecu.link") : save("pecu.link", secret)

const parse = <A>(name: string, or: A): A => {
  try {
    return (JSON.parse(read(name) ?? "null") as A | null) ?? or
  } catch {
    return or
  }
}

const keptPictures = () => {
  if (kept === null) {
    const read = parse<unknown>("pecu.pictures", [])
    kept = Array.isArray(read) ? read.filter((one) => Array.isArray(one) && typeof one[0] === "string" && typeof one[1] === "string") : []
  }
  return kept
}
export const keptPicture = (name: string): Uint8Array | null => {
  const found = keptPictures().find(([one]) => one === name)
  try {
    return found === undefined ? null : Uint8Array.from(atob(found[1]), (letter) => letter.charCodeAt(0))
  } catch {
    return null
  }
}
export const rememberPicture = (name: string, bytes: Uint8Array) => {
  if (left) return
  kept = [[name, btoa(String.fromCharCode(...bytes))] as const, ...keptPictures().filter(([one]) => one !== name)].slice(0, 24)
  while (kept.length > 0 && !put("pecu.pictures", JSON.stringify(kept))) kept = kept.slice(0, -4)
}

/** For a browser that keeps nothing: the face lasts as long as the page. */
let shown: number | null = null
/** The number this device folds its paper face from. Once someone is signed in it is their account's. */
export const keptFace = (): number => {
  const face = parse<unknown>("pecu.face", null)
  if (typeof face === "number" && Number.isInteger(face) && face >= 0 && face <= 0xffffffff) return face
  if (shown === null) rememberFace(shown = crypto.getRandomValues(new Uint32Array(1))[0]!)
  return shown
}
export const rememberFace = (face: number) => { if (!left) save("pecu.face", String(face)) }

/** The plan someone had chosen when they went to their email to sign in. */
export const rememberChoice = (plan: string | null) => plan === null ? forget("pecu.plan") : save("pecu.plan", plan)
export const takeChoice = (): string | null => {
  const plan = read("pecu.plan")
  forget("pecu.plan")
  return plan
}

/** Someone's apps as they last were, so their cards are there before the server answers. It always has the last word. */
interface KeptApp { readonly slug: string; readonly expiresAt: number }
export const rememberApps = (apps: ReadonlyArray<KeptApp>) => {
  if (!left) save("pecu.mine", JSON.stringify(apps))
}
/** Without the ones that ended since. Null on a device that never had a list. */
export const keptApps = (): ReadonlyArray<KeptApp> | null => {
  const apps = parse<unknown>("pecu.mine", null)
  return Array.isArray(apps) ? (apps as ReadonlyArray<KeptApp | null>).filter((app): app is KeptApp => typeof app?.expiresAt === "number" && app.expiresAt > Date.now()) : null
}
/** Someone else is here now, or nobody. */
export const forgetApps = () => forget("pecu.mine")
/** Whether someone is signed in here, as far as this browser knows. */
export const hasSession = (): boolean => {
  try {
    return Object.keys(localStorage).some((name) => name.startsWith("__convexAuthRefreshToken"))
  } catch {
    return false
  }
}
/** The account as it last was, for the time before the server answers. Nothing is paid or changed from it. */
export const rememberAccount = (account: object | null) => {
  if (account === null) forgetAccount()
  // Another tab may have signed out while this answer was on its way.
  else if (!left && hasSession()) save("pecu.account", JSON.stringify(account))
}
export const keptAccount = (): unknown => !hasSession() ? null : parse<unknown>("pecu.account", null)
export const forgetAccount = () => forget("pecu.account")
/** An app that is gone must not show up again for the moment before the server answers. */
export const forgetApp = (slug: string) => {
  const apps = keptApps()
  if (apps?.some((app) => app.slug === slug) === true) rememberApps(apps.filter((app) => app.slug !== slug))
}

/** Where a sign-in link should bring someone back to: the app they were joining. */
export const rememberPlace = (path: string) => save("pecu.back", path)
export const takePlace = (): string | null => {
  const path = read("pecu.back")
  forget("pecu.back")
  // Until 24 December 2026 apps were made at "/", and a link in an email may still lead there.
  if (path === "/") return "/dashboard"
  return path !== null && /^\/(dashboard|plan|settings|a\/[a-z0-9]{10})$/.test(path) ? path : null
}
