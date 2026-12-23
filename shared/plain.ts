/** The size of a value as JSON in bytes, or null when it isn't plain JSON: Convex also takes byte arrays and big integers. */
export const jsonBytes = (value: unknown): number | null => {
  const plain = (one: unknown, depth: number): boolean => {
    if (depth > 12) return false
    if (one === null || typeof one === "string" || typeof one === "boolean") return true
    if (typeof one === "number") return Number.isFinite(one)
    if (Array.isArray(one)) return one.every((item) => plain(item, depth + 1))
    if (typeof one !== "object") return false
    const parent = Object.getPrototypeOf(one)
    return (parent === null || parent === Object.prototype || parent.constructor?.name === "Object") &&
      !(one instanceof ArrayBuffer) && Object.values(one).every((item) => plain(item, depth + 1))
  }
  return plain(value, 0) ? new TextEncoder().encode(JSON.stringify(value)).byteLength : null
}
