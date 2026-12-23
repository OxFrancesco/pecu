import type { Html } from "@effect/ui/html"

// Drawn for Pecu on a 24 grid with a 1.75 stroke and round ends.
const PATHS = {
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  trash: "M4.5 7h15M10 7V4.5h4V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5",
  edit: "M5 19l.8-3.6L15.6 5.6a1.7 1.7 0 012.4 0l.4.4a1.7 1.7 0 010 2.4L8.6 18.2 5 19z",
  share: "M12 14.5V4.5M8.5 8L12 4.5 15.5 8M6 12.5V19h12v-6.5",
  copy: "M9 9h10v10H9zM15 9V5H5v10h4",
  clock: "M12 4.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15zM12 8v4.2l2.8 1.8",
  users: "M9 11.5a3 3 0 100-6 3 3 0 000 6zM3.5 18.5c.6-3 2.7-4.5 5.500-4.500s4.900 1.500 5.500 4.500M15.500 5.800a3 3 0 010 5.400M17 14.300c1.900.600 3.100 2 3.500 4.200",
  user: "M12 11.5a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM5.500 19.500c.7-3.400 3.100-5 6.500-5s5.800 1.600 6.500 5",
  trophy: "M8 4.500h8v5a4 4 0 01-8 0zM8 6H5c0 2.700 1.100 4.200 3.200 4.500M16 6h3c0 2.700-1.100 4.200-3.200 4.500M12 13.500V17M8.500 19.500h7M9.500 19.500c0-1.700.9-2.500 2.500-2.500s2.500.8 2.500 2.500",
  star: "M12 4.500l2.300 4.800 5.200.7-3.800 3.600.9 5.200L12 16.300l-4.600 2.500.9-5.200L4.500 10l5.200-.7z",
  heart: "M12 19s-7-4.200-7-9.300A3.800 3.800 0 0112 7.500a3.800 3.800 0 017 2.200C19 14.800 12 19 12 19z",
  music: "M9 17.500V6l10-2v11.500M9 17.500a2.500 2.500 0 11-5 0 2.500 2.500 0 015 0zM19 15.500a2.500 2.500 0 11-5 0 2.500 2.500 0 015 0z",
  food: "M7 4.500v15M4.500 4.500V9a2.500 2.500 0 005 0V4.500M16.500 19.500v-6M16.500 13.500c-1.700 0-2.500-1.700-2.500-4s1-5 2.500-5z",
  car: "M4.500 16v-3.500l2-5.500h11l2 5.500V16zM4.500 12.500h15M6.500 16v2M17.500 16v2",
  home: "M4.500 11.500L12 5l7.500 6.500M6.500 10v9h11v-9M10.500 19v-5h3v5",
  gift: "M5 10h14v9.500H5zM4 7h16v3H4zM12 7v12.500M12 7c-1-3-5-3-4.500-.8C7.700 7 10 7 12 7zM12 7c1-3 5-3 4.500-.8C16.300 7 14 7 12 7z",
  calendar: "M5 6.500h14v13H5zM5 10.500h14M8.500 4v4M15.500 4v4",
  pin: "M12 20s-6-5.200-6-10a6 6 0 0112 0c0 4.800-6 10-6 10zM12 12a2 2 0 100-4 2 2 0 000 4z",
  money: "M4 7h16v10.500H4zM12 14.700a2.400 2.400 0 100-4.900 2.400 2.400 0 000 4.900zM7 10v.01M17 14.500v.01",
  list: "M9 7h10M9 12h10M9 17h10M5 7v.01M5 12v.01M5 17v.01",
  play: "M8 5.500v13l10.500-6.500z",
  pause: "M8.500 6v12M15.500 6v12",
  shuffle: "M4.500 7.500h3l8 9h4M4.500 16.500h3l2.500-2.800M13 10.300l2.500-2.800h4M17.500 5l2.500 2.500L17.500 10M17.500 14l2.500 2.500-2.500 2.500",
  chat: "M5 5.500h14v10h-7.500L7.500 19v-3.500H5z",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  back: "M15 5l-7 7 7 7",
  forward: "M9 5l7 7-7 7",
  key: "M8 16a4 4 0 110-8 4 4 0 010 8zM12 12h8.500M17 12v3M20.500 12v2.500",
  mail: "M4 6.500h16v11H4zM4.500 7l7.500 6 7.500-6",
  lock: "M6 11h12v8.500H6zM8.500 11V8a3.500 3.500 0 017 0v3",
  code: "M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h2v2h-2zM19 14v.01M14.500 19v.01M18 18h1v1h-1z",
  save: "M12 4.500v10M7.500 10.500L12 15l4.500-4.500M5 19.500h14",
  sparkle: "M12 4l1.800 5.200L19 11l-5.200 1.800L12 18l-1.800-5.200L5 11l5.200-1.800zM18.500 16.500v4M16.500 18.500h4"
} as const

export type IconName = keyof typeof PATHS
export const ICON_NAMES = Object.keys(PATHS) as ReadonlyArray<IconName>

export const Icon = <M>(h: Html.H<M>, options: { readonly name: IconName; readonly className?: string }) =>
  h.svg.attrs({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.75",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  }).class(`shrink-0 ${/(^|\s)(size|w|h)-/.test(options.className ?? "") ? "" : "size-5"} ${options.className ?? ""}`).children(h.path.attr("d", PATHS[options.name]))
