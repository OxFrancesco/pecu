import { UiSchema } from "@effect/ui"
import { Calendar } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { DateTime, Schema } from "effect"
import { Icon } from "./icons.ts"
import { FIELD, HEIGHT, IconButton, type PickOption, SelectField, Sheet } from "./kit.ts"

const pad = (value: number) => String(value).padStart(2, "0")
const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
const utc = (day: string) => DateTime.makeUnsafe(`${day}T00:00:00Z`)

/** "Sat 2 Jan", with the year when it isn't this one. "" for no day. */
export const dayText = (value: string): string =>
  isDay(value)
    ? new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
      ...(value.slice(0, 4) === today().slice(0, 4) ? {} : { year: "numeric" })
    }).format(DateTime.toDateUtc(utc(value)))
    : ""

const Message = UiSchema.TaggedEnum({
  ClickedField: {},
  ClosedCalendar: {},
  PickedDay: { date: Schema.DateTimeUtc },
  RequestedMonth: { month: Schema.DateTimeUtc }
})

// Not `<input type="date">`: Chrome on Android draws an empty one as a blank box.
const DayField = Html.component({
  name: "DayField",
  props: Schema.Struct({ label: Schema.String, value: Schema.String, placeholder: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean, month: Schema.DateTimeUtc }),
  message: Message,
  events: UiSchema.TaggedEnum({ Picked: { value: Schema.String } })
}).make({
  init: ($) => ({ open: false, month: utc(`${(isDay($.props.value) ? $.props.value : today()).slice(0, 7)}-01`) }),
  update: {
    ClickedField: ($) => $.evolve({ open: true, month: () => utc(`${(isDay($.props.value) ? $.props.value : today()).slice(0, 7)}-01`) }),
    ClosedCalendar: ($) => $.evolve({ open: false }),
    PickedDay: ($, { date }) => $.evolve({ open: false }).emit({ _tag: "Picked", value: DateTime.formatIsoDateUtc(date) }),
    RequestedMonth: ($, { month }) => $.evolve({ month: () => month })
  },
  view: (h, model) =>
    h.div.class("flex flex-col").children(
      h.div.class("flex flex-col gap-1.5").children(
        h.span.attr("aria-hidden", "true").class("text-xs font-medium text-muted-foreground").children(h.props.label),
        h.button.attrs({ type: "button", "aria-label": `${h.props.label}: ${dayText(h.props.value) || h.props.placeholder}` }).on("click", Message.ClickedField())
          .class(`${FIELD} ${HEIGHT} press flex items-center justify-between gap-2 text-left`, !isDay(h.props.value) && "text-muted-foreground")
          .children(dayText(h.props.value) || h.props.placeholder, Icon(h, { name: "calendar", className: "size-4 text-muted-foreground" }))
      ),
      Sheet(h, {
        open: model.open,
        title: h.props.label,
        onClose: Message.ClosedCalendar(),
        children: [
          Calendar(h, {
            props: { value: isDay(h.props.value) ? utc(h.props.value) : null, month: model.month, today: utc(today()) },
            onEmit: { Picked: ({ date }) => Message.PickedDay({ date }), RequestedMonth: ({ month }) => Message.RequestedMonth({ month }) },
            view: (calendar) =>
              calendar.root(h.div.class("flex flex-col gap-2 outline-none")).children(
                ...calendar.months.map((month) =>
                  h.div.class("flex flex-col gap-2").children(
                    h.div.class("flex items-center justify-between").children(
                      calendar.previous(IconButton(h, { icon: "back", label: "Previous month" })),
                      month.heading(h.h3.class("text-sm font-medium")).children(month.title),
                      calendar.next(IconButton(h, { icon: "forward", label: "Next month" }))
                    ),
                    month.grid(h.table.class("w-full table-fixed border-collapse")).children(
                      h.thead(h.tr(...calendar.weekdays.map((day, index) =>
                        calendar.weekday({ element: h.th.class("pb-1 text-xs font-medium text-muted-foreground"), index }).children(day.short)))),
                      h.tbody(...month.weeks.map((week) =>
                        h.tr(...week.map((date) =>
                          month.cell({ element: h.td.class("p-0 text-center"), date }).children(
                            month.day({
                              element: h.button.class(
                                "press mx-auto grid size-10 place-items-center rounded-box font-mono text-sm tabular-nums hover:bg-accent data-outside-month:text-muted-foreground data-today:font-semibold data-today:underline data-today:underline-offset-4 data-selected:bg-primary data-selected:text-primary-foreground"
                              ),
                              date
                            }).children(String(DateTime.getPartUtc(date, "day")))
                          )
                        ))
                      ))
                    )
                  )
                )
              )
          })
        ]
      })
    )
})

/** A day, as "2027-01-02" or "" for none. */
export const DateField = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly onPick: (payload: { readonly value: string }) => M
  readonly placeholder?: string | undefined
  readonly key?: string | undefined
}) =>
  DayField(h, {
    key: options.key ?? options.label,
    props: { label: options.label, value: options.value, placeholder: options.placeholder ?? "Pick a day" },
    onEmit: { Picked: ({ value }) => options.onPick({ value }) }
  })

const QUARTERS: ReadonlyArray<PickOption> = Array.from({ length: 96 }, (_, at) => {
  const value = `${pad(Math.floor(at / 4))}:${pad((at % 4) * 15)}`
  return { value, label: value }
})

/** A time in quarters of an hour, as "19:30" or "" for none. */
export const TimeField = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly onPick: (payload: { readonly value: string }) => M
}) =>
  SelectField(h, {
    label: options.label,
    value: options.value,
    options: options.value === "" || !QUARTERS.some((quarter) => quarter.value === options.value)
      ? [{ value: options.value, label: options.value === "" ? "Pick a time" : options.value }, ...QUARTERS]
      : QUARTERS,
    onPick: options.onPick
  })
