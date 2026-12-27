/**
 * What the brand kit offers, for the page and for the script that draws the files (scripts/brandkit.ts). Every one is there twice:
 * `light` goes on light backgrounds or is light itself, `dark` the other way round.
 */
export type Scheme = "light" | "dark"

export interface KitImage {
  readonly id: string
  readonly name: string
  /** The PNG's size in pixels. */
  readonly width: number
  readonly height: number
  /** Also there as an SVG. */
  readonly vector?: boolean
}

export const LOGOS: ReadonlyArray<KitImage> = [
  { id: "logo", name: "Wordmark", width: 2144, height: 864, vector: true },
  { id: "mascot", name: "Mascot", width: 1856, height: 1792, vector: true },
  { id: "profile", name: "Profile picture", width: 1024, height: 1024, vector: true },
  { id: "app-icon", name: "App icon", width: 1024, height: 1024, vector: true }
]
/** Twice the size each place asks for, except YouTube, which asks for this one. */
export const BANNERS: ReadonlyArray<KitImage> = [
  { id: "linkedin-page", name: "LinkedIn page", width: 3024, height: 512 },
  { id: "linkedin-profile", name: "LinkedIn profile", width: 3168, height: 792 },
  { id: "x-header", name: "X", width: 3000, height: 1000 },
  { id: "bluesky-banner", name: "Bluesky", width: 3000, height: 1000 },
  { id: "facebook-cover", name: "Facebook", width: 1704, height: 630 },
  { id: "youtube-banner", name: "YouTube", width: 2560, height: 1440 }
]
export const POSTS: ReadonlyArray<KitImage> = [
  { id: "square", name: "Square post", width: 1080, height: 1080 },
  { id: "portrait", name: "Portrait post", width: 1080, height: 1350 },
  { id: "story", name: "Story", width: 1080, height: 1920 },
  { id: "link-preview", name: "Link preview", width: 2400, height: 1260 },
  { id: "github", name: "GitHub preview", width: 2560, height: 1280 },
  { id: "product-hunt", name: "Product Hunt", width: 2540, height: 1520 },
  { id: "wide", name: "Slide or video cover", width: 1920, height: 1080 }
]
export const KIT_IMAGES: ReadonlyArray<KitImage> = [...LOGOS, ...BANNERS, ...POSTS]

export const kitName = (id: string, scheme: Scheme, type: "png" | "svg") => `pecu-${id}-${scheme}.${type}`
export const kitFile = (id: string, scheme: Scheme, type: "png" | "svg" = "png") => `/brandkit/${kitName(id, scheme, type)}`
export const KIT_ZIP = "/brandkit/pecu-brandkit.zip"

/** The colours of each side, as runtime/theme.css has them. The two tones are the logo's: where its strip turns, and what runs behind. */
export const COLOURS: Record<Scheme, ReadonlyArray<{ readonly id: "paper" | "ink" | "quiet" | "line" | "turns" | "behind"; readonly hex: string }>> = {
  light: [{ id: "paper", hex: "#FCFCFC" }, { id: "ink", hex: "#000000" }, { id: "quiet", hex: "#525252" }, { id: "line", hex: "#E4E4E4" }, { id: "turns", hex: "#737373" }, { id: "behind", hex: "#BFBFBF" }],
  dark: [{ id: "paper", hex: "#000000" }, { id: "ink", hex: "#FFFFFF" }, { id: "quiet", hex: "#A4A4A4" }, { id: "line", hex: "#242424" }, { id: "turns", hex: "#8C8C8C" }, { id: "behind", hex: "#404040" }]
}
export const FONTS = [
  { name: "Geist", mono: false, link: "https://fonts.google.com/specimen/Geist" },
  { name: "Geist Mono", mono: true, link: "https://fonts.google.com/specimen/Geist+Mono" }
] as const
