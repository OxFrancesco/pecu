import { Avatar, Button, DateField, dayText, Empty, every, Form, Html, IconButton, List, Me, Page, Row, Schema, Section, Sheet, table, TextField, Top, UiSchema } from "pecu"

// One dinner for each person and night. When two people pick the same night at once, it belongs to the first.
const Dinners = table("dinners", { day: Schema.String, dish: Schema.String })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedSheet: {},
  UpdatedDay: { value: Schema.String },
  UpdatedDish: { value: Schema.String },
  SubmittedDinner: {},
  ClickedRemove: { id: Schema.String },
  Ticked: { now: Schema.Number }
})

const todayOf = (now: number) => {
  const date = new Date(now)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const dayOfMonth = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${dayOfMonth}`
}

export default Html.component({
  name: "DinnerWeek",
  model: Schema.Struct({ adding: Schema.Boolean, day: Schema.String, dish: Schema.String, now: Schema.Number }),
  message: Msg,
  queries: { dinners: Dinners.live, me: Me.live }
}).make({
  init: () => ({ adding: false, day: "", dish: "", now: Date.now() }),
  subscriptions: () => [every(60, (now) => Msg.Ticked({ now }))],
  update: {
    ClickedAdd: ($) => $.evolve({ adding: true, day: "", dish: "" }),
    ClosedSheet: ($) => $.evolve({ adding: false }),
    UpdatedDay: ($, { value }) => $.evolve({ day: value }),
    UpdatedDish: ($, { value }) => $.evolve({ dish: value }),
    SubmittedDinner: ($) => {
      const day = $.model.day
      const dish = $.model.dish.trim()
      if (day === "" || dish === "" || Dinners.rows($.queries.dinners).some((dinner) => dinner.day === day && dinner.by !== Me.of($.queries.me).id)) return $.model
      return $.evolve({ adding: false, day: "", dish: "" }).run(Dinners.put(`${day}/${Me.of($.queries.me).id}`, { day, dish }))
    },
    ClickedRemove: ($, { id }) => $.evolve({}).run(Dinners.remove(id)),
    Ticked: ($, { now }) => $.evolve({ now })
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const all = [...Dinners.rows(h.queries.dinners)].sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at)
    const cookOf = (day: string) => all.find((dinner) => dinner.day === day)
    // Someone who was a moment too late still sees their own, with who has the night.
    const dinners = all.filter((dinner) => cookOf(dinner.day)?.id === dinner.id || dinner.by === me.id)
    const today = todayOf(model.now)
    const next = all.find((dinner) => dinner.day >= today)
    // A night belongs to whoever took it first, until they give it up.
    const taken = dinners.find((dinner) => dinner.day === model.day && dinner.by !== me.id)
    const add = Button(h, { onPress: Msg.ClickedAdd() }).children("Pick a night")

    return Page(h, {
      footer: dinners.length === 0 ? undefined : [add],
      children: [
        next !== undefined && Top(h, {
          art: "fork and knife with plate",
          value: next.dish,
          label: next.by === me.id ? "You are cooking" : `${next.byName} is cooking`,
          detail: next.day === today ? "Tonight" : dayText(next.day)
        }),
        Section(h, {
          title: "The week",
          children: [
            dinners.length === 0
              ? Empty(h, { art: "spaghetti", text: "Pick a night to cook", action: [add] })
              : List(h, {
                label: "Dinners",
                children: dinners.map((dinner) => {
                  const mine = dinner.by === me.id
                  return Row(h, {
                    key: dinner.id,
                    title: dinner.dish,
                    detail: cookOf(dinner.day)?.id === dinner.id
                      ? `${dinner.by === me.id ? "You" : dinner.byName} · ${dinner.day === today ? "Tonight" : dayText(dinner.day)}`
                      : `${cookOf(dinner.day)?.byName ?? "Someone"} cooks on ${dayText(dinner.day)}. Pick another night.`,
                    leading: [Avatar(h, { name: dinner.byName })],
                    selected: mine,
                    trailing: mine
                      ? [IconButton(h, { icon: "trash", label: `Remove ${dinner.dish}`, variant: "destructive", onPress: Msg.ClickedRemove({ id: dinner.id }) })]
                      : undefined
                  })
                })
              })
          ]
        }),
        Sheet(h, {
          open: model.adding,
          title: "Pick a night to cook",
          onClose: Msg.ClosedSheet(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedDinner(),
              children: [
                DateField(h, { label: "Night", value: model.day, onPick: ({ value }) => Msg.UpdatedDay({ value }) }),
                TextField(h, { label: "What are you making", value: model.dish, placeholder: "Lasagne", onInput: ({ value }) => Msg.UpdatedDish({ value }) }),
                taken !== undefined && h.p.attr("role", "status").class("text-sm text-muted-foreground").children(`${taken.byName} cooks that night. Pick another one.`),
                Button(h, { type: "submit", disabled: model.day === "" || model.dish.trim() === "" || taken !== undefined }).children("I'll cook it")
              ]
            })
          ]
        })
      ]
    })
  }
})
