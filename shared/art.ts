/**
 * The pictures a card can have. Each is a small grey image in public/art, written by scripts/art.ts from Microsoft's
 * Fluent Emoji (MIT). The model picks one by name, for the app's card and for its empty lists.
 */
const NAMES = `
pizza, hamburger, french fries, hot dog, taco, burrito, sushi, spaghetti, steaming bowl, curry rice, green salad, bread, croissant,
cheese wedge, meat on bone, poultry leg, fried shrimp, lobster, cooking, shallow pan of food, pot of food, popcorn, birthday cake,
shortcake, cupcake, doughnut, cookie, ice cream, chocolate bar, pancakes, waffle, strawberry, watermelon, avocado, lemon, red apple,
banana, pineapple, hot beverage, teapot, clinking beer mugs, wine glass, cocktail glass, tropical drink, bubble tea,
bottle with popping cork, clinking glasses, fork and knife with plate, shopping cart, shopping bags, receipt,
tennis, ping pong, badminton, soccer ball, basketball, volleyball, american football, baseball, rugby football, bowling, pool 8 ball,
bullseye, boxing glove, flag in hole, bicycle, running shoe, skateboard, roller skate, ice skate, skis, sled, canoe, sailboat,
fishing pole, trophy, sports medal, stopwatch, flying disc, kite, chequered flag, racing car, horse face,
game die, video game, chess pawn, joker, slot machine, puzzle piece, crystal ball, magic wand,
tent, camping, snow-capped mountain, beach with umbrella, desert island, airplane, automobile, sport utility vehicle, minibus,
locomotive, motor scooter, ship, luggage, backpack, world map, compass, hotel, house, house with garden, key, roller coaster, ferris wheel,
party popper, balloon, confetti ball, wrapped gift, mirror ball, musical notes, guitar, microphone, headphone, drum, radio, trumpet,
performing arts, clapper board, admission tickets, fireworks, sparkler, christmas tree, snowman, jack-o-lantern, ring, bouquet, crown,
top hat, circus tent, camera,
clipboard, spiral calendar, memo, pushpin, books, open book, graduation cap, light bulb, laptop, toolbox, hammer and wrench, broom,
basket, bed, couch and lamp, potted plant, seedling, sunflower, baby bottle, teddy bear, dog face, cat face, umbrella, snowflake, sun,
fire, rocket, money bag, coin, credit card, ballot box with ballot, balance scale, megaphone, envelope, speech balloon, alarm clock,
hourglass not done, magnifying glass tilted left, locked, shield, package, red heart, star, stethoscope, t-shirt, dress,
artist palette, framed picture, yarn, scissors, gem stone, ghost, robot, alien monster, dragon, unicorn, sauropod, duck, ewe,
baby chick, penguin, whale, octopus
`

export const ART_NAMES: ReadonlyArray<string> = NAMES.split(",").map((name) => name.trim()).filter((name) => name !== "")
const known = new Set(ART_NAMES)

/** The picture for a name the model gave, or null when there is none. */
export const artOf = (name: string): string | null => {
  const asked = name.trim().toLowerCase()
  return known.has(asked) ? asked : null
}

export const artFile = (name: string): string => `/art/${name.replaceAll(" ", "-")}.bin`

/** Width and height of a picture. Two to a byte: 0 is nothing there, 1 to 15 is black to white. */
export const ART_SIZE = 112

/** Exactly this many bytes, or it isn't a picture. */
export const ART_BYTES = (ART_SIZE * ART_SIZE) / 2

export interface Picture {
  readonly size: number
  /** 0 to 1, black to white. Only means something where `there` is above 0. */
  readonly light: Float32Array
  readonly there: Float32Array
}

export const readArt = (bytes: Uint8Array): Picture => {
  const count = ART_SIZE * ART_SIZE
  const light = new Float32Array(count)
  const there = new Float32Array(count)
  for (let at = 0; at < count; at++) {
    const byte = bytes[at >> 1] ?? 0
    const value = at % 2 === 0 ? byte >> 4 : byte & 15
    there[at] = value === 0 ? 0 : 1
    light[at] = value === 0 ? 0 : (value - 1) / 14
  }
  return { size: ART_SIZE, light, there }
}
