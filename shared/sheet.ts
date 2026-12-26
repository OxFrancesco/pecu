// An app's tables as a person would want them in a spreadsheet.

export interface SheetRow {
  readonly id: string
  readonly table: string
  readonly data: Record<string, unknown>
  readonly byName: string
  readonly at: number
}

/** "personId" is "Person", "paid_by" is "Paid by". */
export const heading = (field: string): string => {
  const words = field.replace(/(?<=[a-z\d])(?=[A-Z])/g, " ").replaceAll(/[_-]+/g, " ").trim().toLowerCase().replace(/\s+ids?$/, "")
  return words === "" ? field : words[0]!.toUpperCase() + words.slice(1)
}

/** Google allows 100 characters in a tab's name and leaves some out. */
const tabOf = (table: string) => heading(table).replaceAll(/[[\]*?:/\\']/g, " ").trim().slice(0, 60) || "Data"

const ID = /^[a-z0-9]{32}$/

/** What stands for a row where another one points at it: its first words. */
const nameOf = (row: SheetRow): string => Object.values(row.data).find((value): value is string => typeof value === "string" && value.trim() !== "" && !ID.test(value)) ?? ""

const when = (at: number, zone: string) => {
  const format = (timeZone: string) => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone }).format(at)
  try {
    return format(zone)
  } catch {
    return format("UTC")
  }
}

/** A tab for each table: a line of headings and then its rows. Ids become the names of what they mean. */
export const tablesOf = (rows: ReadonlyArray<SheetRow>, people: ReadonlyArray<{ readonly id: string; readonly name: string }>, zone: string): ReadonlyArray<{ readonly name: string; readonly values: ReadonlyArray<ReadonlyArray<string | number | boolean>> }> => {
  const names = new Map([...rows.map((row) => [row.id, nameOf(row)] as const).filter(([, name]) => name !== ""), ...people.map((one) => [one.id, one.name] as const)])
  const cell = (value: unknown): string | number | boolean => {
    if (value === null || value === undefined) return ""
    // What points at something with no name, such as a photo, says nothing in a sheet.
    if (typeof value === "string") return names.get(value) ?? (ID.test(value) ? "" : value)
    if (typeof value === "number" || typeof value === "boolean") return value
    if (Array.isArray(value)) return value.map(cell).join(", ")
    return JSON.stringify(value)
  }
  const tables = new Map<string, Array<SheetRow>>()
  for (const row of rows) {
    const known = tables.get(row.table)
    if (known === undefined) tables.set(row.table, [row])
    else known.push(row)
  }
  const used = new Set<string>()
  return [...tables].slice(0, 20).map(([table, own]) => {
    // The database keeps fields by the alphabet. Words come first here, then numbers and ticks, and what is empty in every row is left out.
    const filled = [...new Set(own.flatMap((row) => Object.keys(row.data)))].filter((field) => own.some((row) => cell(row.data[field]) !== "")).slice(0, 40)
    const isWords = (field: string) => own.some((row) => typeof cell(row.data[field]) === "string" && cell(row.data[field]) !== "")
    const fields = [...filled.filter(isWords), ...filled.filter((field) => !isWords(field))]
    let name = tabOf(table)
    for (let count = 2; used.has(name); count++) name = `${tabOf(table)} ${count}`
    used.add(name)
    return { name, values: [[...fields.map(heading), "Added by", "Added"], ...own.map((row) => [...fields.map((field) => cell(row.data[field])), row.byName, when(row.at, zone)])] }
  })
}
