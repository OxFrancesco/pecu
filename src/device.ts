// This device's key. It proves which apps were made here and which guest this is. Only its hash reaches the database.
const read = (name: string): string | null => {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}
const save = (name: string, value: string) => {
  try {
    localStorage.setItem(name, value)
  } catch {
    // A private window without storage: the key lasts as long as the page.
  }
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
export const forgetDevice = () => ["pecu.name", "pecu.passkey", "pecu.link", "pecu.back", "pecu.pictures"].forEach(forget)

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

/** The names of the last pictures shown here, so the next visit can ask for them before it knows which apps there are. */
export const recentPictures = (): ReadonlyArray<string> => (read("pecu.pictures") ?? "").split("|").filter((name) => name !== "")
export const rememberPicture = (name: string) => save("pecu.pictures", [name, ...recentPictures().filter((one) => one !== name)].slice(0, 12).join("|"))

/** Where a sign-in link should bring someone back to: the app they were joining. */
export const rememberPlace = (path: string) => save("pecu.back", path)
export const takePlace = (): string | null => {
  const path = read("pecu.back")
  forget("pecu.back")
  return path !== null && /^\/(a\/[a-z0-9]{10})?$/.test(path) ? path : null
}
