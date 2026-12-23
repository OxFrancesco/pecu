// Draws the picture chats show for pecu.app itself: bun scripts/preview.ts
import { drawCards } from "../builder/card.ts"
import { browser } from "../builder/tryout.ts"

await Bun.write("public/preview.png", await drawCards([
  { title: "Friday padel", art: "tennis" },
  { title: "Cabin dinners", art: "pot of food" },
  { title: "Secret Santa", art: "wrapped gift" }
]))
await (await browser()).close()
process.exit(0)
