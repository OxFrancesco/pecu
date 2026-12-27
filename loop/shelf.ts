import type { DurableObjectSqliteDatabase } from "@earendil-works/chord/sqlite/cloudflare"

/** A Durable Object takes 2 MB in one row, and a character is at most three bytes. */
const PIECE = 500_000

/**
 * Long texts, next to what Pi keeps: the job, every version that works and what the phones showed. Together they can be larger than
 * a row may be, and one row too many ends Pi's whole session. Put something here before the commit that names it.
 */
export interface Shelf {
  readonly put: (key: string, text: string) => Promise<void>
  readonly get: (key: string) => Promise<string | null>
}

export const openShelf = async (database: DurableObjectSqliteDatabase): Promise<Shelf> => {
  await database.exec("CREATE TABLE IF NOT EXISTS shelf (key TEXT, piece INTEGER, text TEXT, PRIMARY KEY (key, piece))")
  return {
    put: (key, text) =>
      database.transaction(async (now) => {
        await now.run("DELETE FROM shelf WHERE key = ?", key)
        for (let piece = 0; piece === 0 || piece * PIECE < text.length; piece++) {
          await now.run("INSERT INTO shelf (key, piece, text) VALUES (?, ?, ?)", key, piece, text.slice(piece * PIECE, (piece + 1) * PIECE))
        }
      }),
    get: async (key) => {
      const pieces = await database.all<{ text: string }>("SELECT text FROM shelf WHERE key = ? ORDER BY piece", key)
      return pieces.length === 0 ? null : pieces.map(({ text }) => text).join("")
    }
  }
}
