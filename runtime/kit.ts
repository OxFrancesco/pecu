import { Button as ButtonPart, type ButtonElement, Switch as SwitchPart } from "@effect/ui-kit"
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Icon, type IconName } from "./icons.ts"

const cx = (...tokens: ReadonlyArray<string | false | null | undefined>) => tokens.filter(Boolean).join(" ")

// Four variants and three sizes, one black button per view.
const BUTTON = {
  base: "press inline-flex shrink-0 items-center justify-center gap-2 rounded-box text-sm font-medium whitespace-nowrap disabled:cursor-not-allowed",
  variant: {
    default: "bg-primary text-primary-foreground hover:opacity-90 disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100",
    secondary: "bg-secondary text-secondary-foreground hover:bg-accent disabled:text-muted-foreground",
    ghost: "text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50",
    destructive: "bg-destructive text-destructive-foreground hover:opacity-90 disabled:opacity-50"
  },
  size: {
    sm: "h-8 px-3 pointer-coarse:h-10",
    default: "h-9 px-4 pointer-coarse:h-11",
    icon: "size-8 pointer-coarse:size-10"
  }
} as const

export interface ButtonOptions<M> {
  readonly variant?: keyof typeof BUTTON.variant | undefined
  readonly size?: keyof typeof BUTTON.size | undefined
  readonly onPress?: M | undefined
  readonly disabled?: boolean | undefined
  readonly type?: "button" | "submit" | undefined
  readonly className?: string | undefined
}

/** A button's classes, for a link drawn as one. */
export const buttonClass = (options: { readonly variant?: keyof typeof BUTTON.variant; readonly size?: keyof typeof BUTTON.size }) =>
  cx(BUTTON.base, BUTTON.variant[options.variant ?? "default"], BUTTON.size[options.size ?? "default"])

/** `Button(h, { onPress: Msg.ClickedAdd() }).children("Add")` */
export const Button = <M>(h: Html.H<M>, options: ButtonOptions<M> = {}): ButtonElement<M> =>
  ButtonPart(h, { props: { disabled: options.disabled, type: options.type ?? "button" }, onPress: options.onPress })
    .class(cx(BUTTON.base, BUTTON.variant[options.variant ?? "default"], BUTTON.size[options.size ?? "default"], options.className))

/** A button that is only an icon. `label` names it for screen readers. */
export const IconButton = <M>(h: Html.H<M>, options: {
  readonly icon: IconName
  readonly label: string
  readonly onPress?: M | undefined
  readonly variant?: keyof typeof BUTTON.variant | undefined
  readonly disabled?: boolean | undefined
}) =>
  // A red square on every row of a list shouts, so an icon that deletes is only a red icon.
  Button(h, {
    variant: options.variant === "destructive" ? "ghost" : options.variant ?? "ghost",
    size: "icon",
    onPress: options.onPress,
    disabled: options.disabled,
    className: options.variant === "destructive" ? "text-destructive-text hover:text-destructive-text" : undefined
  })
    .attrs({ "aria-label": options.label, title: options.label })
    .children(Icon(h, { name: options.icon }))

/** The whole screen: one column, with an optional bar of actions fixed at the bottom. */
export const Page = <M, C extends View.Children<M>, F extends View.Children<M> = readonly []>(h: Html.H<M>, options: {
  readonly children: C
  readonly footer?: F | undefined
}) =>
  h.main.class("mx-auto flex min-h-dvh w-full max-w-xl flex-col").children(
    h.div.class("flex flex-1 flex-col gap-6 px-4 pt-4 pb-8").children(options.children),
    options.footer !== undefined && h.div.class("sticky bottom-0 bg-linear-to-t from-background from-70% to-transparent px-4 pt-6 pb-4").children(
      h.div.class("flex items-center gap-2 *:flex-1").children(options.footer)
    )
  )

export const Section = <M, C extends View.Children<M>, A extends View.Children<M> = readonly []>(h: Html.H<M>, options: {
  readonly title?: string | undefined
  readonly action?: A | undefined
  readonly children: C
}) =>
  h.section.class("flex flex-col gap-3").children(
    options.title !== undefined && h.div.class("flex min-h-8 items-center justify-between gap-3").children(
      h.h2.class("text-base font-semibold").children(options.title),
      options.action !== undefined && h.div.class("flex shrink-0 items-center gap-2").children(options.action)
    ),
    h.div.class("flex flex-col gap-3").children(options.children)
  )

/** A bordered box. Never put one inside another. */
export const Card = <M, C extends View.Children<M>>(h: Html.H<M>, options: { readonly children: C }) =>
  h.div.class("flex flex-col gap-3 rounded-box border bg-card p-4").children(options.children)

/** A bordered box of `Row`s with hairlines between them. */
export const List = <M, C extends View.Children<M>>(h: Html.H<M>, options: { readonly label: string; readonly children: C }) =>
  h.ul.attr("aria-label", options.label).class("divide-y overflow-hidden rounded-box border bg-card").children(options.children)

export const Row = <M, L extends View.Children<M> = readonly [], T extends View.Children<M> = readonly []>(h: Html.H<M>, options: {
  readonly key: string
  readonly title: string
  readonly detail?: string | undefined
  readonly leading?: L | undefined
  readonly trailing?: T | undefined
  readonly onPress?: M | undefined
  readonly selected?: boolean | undefined
  readonly done?: boolean | undefined
}) => {
  const text = h.span.class("flex min-w-0 flex-1 flex-col text-left").children(
    h.span.class(cx("font-medium", options.done === true && "text-muted-foreground line-through")).children(options.title),
    options.detail !== undefined && options.detail !== "" && h.span.class("text-xs text-muted-foreground").children(options.detail)
  )
  return h.li.key(options.key).class(cx("flex min-h-14 items-center gap-3 pr-3", options.selected === true && "bg-accent")).children(
    options.onPress === undefined
      ? h.div.class("flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4").children(...(options.leading ?? []), text)
      : ButtonPart(h, { onPress: options.onPress })
        .attr("aria-pressed", options.selected === undefined ? undefined : options.selected ? "true" : "false")
        .class("flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 pl-4 hover:bg-accent").children(...(options.leading ?? []), text),
    options.trailing !== undefined && h.div.class("flex shrink-0 items-center gap-1").children(options.trailing)
  )
}

const FIELD = "w-full rounded-box border border-input bg-background px-3 text-foreground placeholder:text-muted-foreground disabled:opacity-50"
const HEIGHT = "h-9 pointer-coarse:h-11"
type Typed<M> = (payload: { readonly value: string }) => M

const Labelled = <M, C extends View.Children<M>>(h: Html.H<M>, options: {
  readonly label: string
  readonly hint?: string | undefined
  readonly error?: string | undefined
  readonly children: C
}) =>
  h.label.class("flex flex-col gap-1.5").children(
    h.span.class("text-xs font-medium text-muted-foreground").children(options.label),
    h.span.class("flex flex-col").children(options.children),
    options.error !== undefined && options.error !== ""
      ? h.span.attr("role", "alert").class("text-xs text-destructive-text").children(options.error)
      : options.hint !== undefined && h.span.class("text-xs text-muted-foreground").children(options.hint)
  )

/** One line of text. `kind: "number"` or `"money"` brings up a number pad. The value is always a string. */
export const TextField = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly onInput: Typed<M>
  readonly placeholder?: string | undefined
  readonly kind?: "text" | "number" | "money" | "date" | "time" | undefined
  readonly hint?: string | undefined
  readonly error?: string | undefined
}) =>
  Labelled(h, {
    label: options.label,
    hint: options.hint,
    error: options.error,
    children: [
      h.input.attrs({
        type: options.kind === "date" || options.kind === "time" ? options.kind : "text",
        inputmode: options.kind === "number" ? "numeric" : options.kind === "money" ? "decimal" : "text",
        autocomplete: "off",
        placeholder: options.placeholder ?? ""
      }).value(options.value).on("input", options.onInput).class(cx(FIELD, HEIGHT))
    ]
  })

export const TextArea = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly onInput: Typed<M>
  readonly placeholder?: string | undefined
}) =>
  Labelled(h, {
    label: options.label,
    children: [
      h.textarea.attrs({ rows: "3", placeholder: options.placeholder ?? "" })
        .value(options.value).on("input", options.onInput).class(cx(FIELD, "resize-none py-2"))
    ]
  })

export interface PickOption {
  readonly value: string
  readonly label: string
}

export const SelectField = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly options: ReadonlyArray<PickOption>
  readonly onPick: Typed<M>
}) =>
  Labelled(h, {
    label: options.label,
    children: [
      h.select.value(options.value).on("change", options.onPick).class(cx(FIELD, HEIGHT)).children(
        options.options.map((option) => h.option.key(option.value).attr("value", option.value).children(option.label))
      )
    ]
  })

interface Segments<M> {
  readonly label: string
  readonly value: string
  readonly options: ReadonlyArray<PickOption>
  readonly onPick: (value: string) => M
}

/** Two to four views to switch between. The label is only for screen readers. */
export const Tabs = <M>(h: Html.H<M>, options: Segments<M>) =>
  h.div.attrs({ role: "group", "aria-label": options.label }).class("flex gap-1 rounded-box bg-secondary p-1").children(
    options.options.map((option) =>
      ButtonPart(h, { onPress: options.onPick(option.value) }).key(option.value)
        .attr("aria-pressed", option.value === options.value ? "true" : "false")
        .class(cx(
          "press h-7 min-w-0 flex-1 truncate rounded-box px-2 text-sm font-medium pointer-coarse:h-9",
          option.value === options.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
        )).children(option.label)
    )
  )

/** One of two to four short options, side by side, under its label. */
export const Choice = <M>(h: Html.H<M>, options: Segments<M>) =>
  h.div.class("flex flex-col gap-1.5").children(
    h.span.attr("aria-hidden", "true").class("text-xs font-medium text-muted-foreground").children(options.label),
    Tabs(h, options)
  )

export const Toggle = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly checked: boolean
  readonly onToggle: (payload: { readonly checked: boolean }) => M
}) =>
  SwitchPart(h, {
    props: { checked: options.checked },
    onToggle: options.onToggle,
    view: (parts) =>
      h.label.class("flex min-h-10 items-center justify-between gap-3").children(
        h.span.class("text-sm").children(options.label),
        parts.root(h.button.class("relative h-6 w-10 shrink-0 rounded-full bg-input transition-colors duration-150 data-checked:bg-primary"))
          .children(parts.thumb(h.span.class("absolute top-0.5 left-0.5 size-5 rounded-full bg-background shadow-sm transition-[translate] duration-150 data-checked:translate-x-4")))
      )
  })

/** A tick box to use as a `Row`'s leading or trailing part. */
export const Check = <M>(h: Html.H<M>, options: { readonly label: string; readonly checked: boolean; readonly onToggle: M }) =>
  ButtonPart(h, { onPress: options.onToggle })
    .attrs({ role: "checkbox", "aria-checked": options.checked ? "true" : "false", "aria-label": options.label })
    .class("press -m-2 grid size-10 shrink-0 place-items-center rounded-box").children(
      h.span.class(cx(
        "grid size-5 place-items-center rounded-[6px] border",
        options.checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"
      )).children(options.checked && Icon(h, { name: "check", className: "size-3.5" }))
    )

/** A number with less and more buttons, after its label. `compact` hides the label, for a `Row` whose title already says it. */
export const Stepper = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: number
  readonly min?: number | undefined
  readonly max?: number | undefined
  readonly compact?: boolean | undefined
  readonly onChange: (value: number) => M
}) =>
  h.div.attrs({ role: "group", "aria-label": options.label }).class("flex min-h-10 items-center justify-between gap-3").children(
    options.compact !== true && h.span.attr("aria-hidden", "true").class("min-w-0 flex-1 text-sm font-medium").children(options.label),
    h.div.class("flex shrink-0 items-center gap-1").children(
      IconButton(h, {
        icon: "minus",
        label: `Less: ${options.label}`,
        variant: "secondary",
        disabled: options.min !== undefined && options.value <= options.min,
        onPress: options.onChange(options.value - 1)
      }),
      h.span.class("min-w-8 text-center font-mono font-medium tabular-nums").children(String(options.value)),
      IconButton(h, {
        icon: "plus",
        label: `More: ${options.label}`,
        variant: "secondary",
        disabled: options.max !== undefined && options.value >= options.max,
        onPress: options.onChange(options.value + 1)
      })
    )
  )

/** One field and its button on a line, for adding to a list. Enter submits it. */
export const AddBar = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly onInput: Typed<M>
  readonly onSubmit: M
  readonly button: string
  readonly placeholder?: string | undefined
}) =>
  h.form.class("flex gap-2").on("submit", options.onSubmit).children(
    h.input.attrs({ type: "text", "aria-label": options.label, placeholder: options.placeholder ?? options.label, autocomplete: "off" })
      .value(options.value).on("input", options.onInput).class(cx(FIELD, HEIGHT, "min-w-0 flex-1")),
    Button(h, { type: "submit", disabled: options.value.trim() === "" }).children(options.button)
  )

export const Form = <M, C extends View.Children<M>>(h: Html.H<M>, options: { readonly onSubmit: M; readonly children: C }) =>
  h.form.class("flex flex-col gap-4").on("submit", options.onSubmit).children(options.children)

/** A panel from the bottom on phones, a dialog on wide screens. The Model holds `open`. */
export const Sheet = <M, C extends View.Children<M>>(h: Html.H<M>, options: {
  readonly open: boolean
  readonly title: string
  readonly onClose: M
  readonly children: C
}) =>
  h.dialog.attr("aria-label", options.title).class("sheet rounded-box bg-popover text-popover-foreground shadow-lg")
    .modal(options.open).on("cancel", options.onClose).on("close", options.onClose).children(
      h.div.class("flex flex-col gap-4 p-4 pb-6").children(
        h.div.class("flex items-center justify-between gap-3").children(
          h.h2.class("text-base font-semibold").children(options.title),
          IconButton(h, { icon: "close", label: "Close", onPress: options.onClose })
        ),
        h.div.class("flex flex-col gap-4").children(options.children)
      )
    )

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]?.toUpperCase() ?? "").join("") || "?"

export const Avatar = <M>(h: Html.H<M>, options: { readonly name: string }) =>
  h.span.attrs({ role: "img", "aria-label": options.name, title: options.name })
    .class("grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground")
    .children(initials(options.name))

const TONE = {
  neutral: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive-text"
} as const

export const Badge = <M>(h: Html.H<M>, options: { readonly text: string; readonly tone?: keyof typeof TONE | undefined }) =>
  h.span.class(cx("inline-flex h-6 shrink-0 items-center rounded-full bg-secondary px-2.5 text-xs font-medium", TONE[options.tone ?? "neutral"]))
    .children(options.text)

/** A number in the numbers font. */
export const Num = <M>(h: Html.H<M>, options: { readonly value: string | number; readonly className?: string | undefined }) =>
  h.span.class(cx("font-mono font-medium tabular-nums", options.className)).children(String(options.value))

/** One big figure with its name under it. */
export const Stat = <M>(h: Html.H<M>, options: { readonly label: string; readonly value: string | number }) =>
  h.div.class("flex min-w-0 flex-1 flex-col").children(
    h.span.class("font-mono text-3xl font-semibold tracking-tight tabular-nums").children(String(options.value)),
    h.span.class("text-xs text-muted-foreground").children(options.label)
  )

export const Bar = <M>(h: Html.H<M>, options: { readonly label: string; readonly value: number; readonly max: number }) =>
  h.div.attrs({
    role: "progressbar",
    "aria-label": options.label,
    "aria-valuenow": String(options.value),
    "aria-valuemin": "0",
    "aria-valuemax": String(options.max)
  }).class("h-1.5 w-full overflow-hidden rounded-full bg-secondary").children(
    h.div.class("h-full rounded-full bg-primary transition-[width] duration-200")
      .style({ width: `${options.max <= 0 ? 0 : Math.max(0, Math.min(100, (options.value / options.max) * 100))}%` })
  )

export const Empty = <M>(h: Html.H<M>, options: { readonly icon: IconName; readonly text: string }) =>
  h.div.class("flex flex-col items-center gap-2 rounded-box border border-dashed px-6 py-10 text-center text-muted-foreground").children(
    Icon(h, { name: options.icon, className: "size-6" }),
    h.p.class("text-sm text-balance").children(options.text)
  )
