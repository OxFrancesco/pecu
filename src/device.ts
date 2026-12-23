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

const makeKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("")

const known = read("pecu.key")
export const deviceKey: string = known ?? makeKey()
if (known === null) save("pecu.key", deviceKey)

export const rememberedName = (): string => read("pecu.name") ?? ""
export const rememberName = (name: string) => save("pecu.name", name)
