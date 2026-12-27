/** How long the line about a template may be. */
export const ABOUT = { least: 10, most: 160 }
/** How long its maker's name may be. */
export const MAKER = 40
/** How many are on the page at first, and how many more each time. */
export const PAGE = 24

/** The ones that come with Pecu, each an app under runtime. scripts/house-templates.ts puts them in. */
export const HOUSE = [
  { file: "samples/bill.ts", title: "Dinner bill", art: "receipt", about: "Add each dish and its price. Everyone ticks what they had and sees what they owe." },
  { file: "templates/trip.ts", title: "Weekend trip", art: "camping", about: "Claim what to bring, say who's driving, split shared costs equally and see who pays whom." },
  { file: "templates/padel.ts", title: "Padel tournament", art: "tennis", about: "Random pairs each round, for 4 or more players. Enter the scores and the ranking updates." },
  { file: "templates/dinners.ts", title: "Dinner rota", art: "pot of food", about: "Everyone picks a night to cook and says what they're making. Each night has one cook." },
  { file: "templates/playlist.ts", title: "Party playlist", art: "mirror ball", about: "Add songs and vote. The one with the most votes is next up, and the host marks each one played." },
  { file: "samples/pong.ts", title: "Pong", art: "ping pong", about: "Drag your paddle and be first to 7. Play a friend on another phone, or the computer when you're alone." }
] as const
