// Every part that moves, on one page, for looking at: bun scripts/play.ts runtime/samples/parts.ts ...
import { AddBar, Bar, Button, Card, Check, Choice, DateField, dayText, Html, IconButton, List, Page, Row, Schema, Section, Sheet, Stepper, table, Tabs, TextField, TimeField, Toggle, UiSchema } from "poof"

const Things = table("things", { name: Schema.String, done: Schema.Boolean })
const Msg = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String },
  UpdatedName: { value: Schema.String },
  SubmittedThing: {},
  ToggledThing: { id: Schema.String, done: Schema.Boolean },
  ClickedRemove: { id: Schema.String },
  ClickedOpen: {},
  ClosedSheet: {},
  PickedDay: { value: Schema.String },
  PickedTime: { value: Schema.String },
  ToggledOption: { checked: Schema.Boolean },
  ChangedCount: { value: Schema.Number }
})

export default Html.component({
  name: "Parts",
  model: Schema.Struct({ tab: Schema.String, name: Schema.String, open: Schema.Boolean, day: Schema.String, time: Schema.String, on: Schema.Boolean, count: Schema.Number }),
  message: Msg,
  queries: { things: Things.live }
}).make({
  init: () => ({ tab: "list", name: "", open: false, day: "", time: "", on: false, count: 2 }),
  update: {
    PickedTab: ($, { value }) => $.evolve({ tab: value }),
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedThing: ($) => $.model.name.trim() === "" ? $.model : $.evolve({ name: "" }).run(Things.add({ name: $.model.name.trim(), done: false })),
    ToggledThing: ($, { id, done }) => $.evolve({}).run(Things.update(id, { done })),
    ClickedRemove: ($, { id }) => $.evolve({}).run(Things.remove(id)),
    ClickedOpen: ($) => $.evolve({ open: true }),
    ClosedSheet: ($) => $.evolve({ open: false }),
    PickedDay: ($, { value }) => $.evolve({ day: value }),
    PickedTime: ($, { value }) => $.evolve({ time: value }),
    ToggledOption: ($, { checked }) => $.evolve({ on: checked }),
    ChangedCount: ($, { value }) => $.evolve({ count: value })
  },
  view: (h, model) => {
    const things = Things.rows(h.queries.things)
    return Page(h, {
      children: [
        Tabs(h, { label: "Parts", value: model.tab, options: [{ value: "list", label: "List" }, { value: "form", label: "Form" }, { value: "more", label: "More" }], onPick: (value) => Msg.PickedTab({ value }) }),
        model.tab === "list" && Section(h, {
          title: "Things",
          children: [
            AddBar(h, { label: "Add a thing", value: model.name, button: "Add", onInput: ({ value }) => Msg.UpdatedName({ value }), onSubmit: Msg.SubmittedThing() }),
            List(h, {
              label: "Things",
              children: things.map((thing) =>
                Row(h, {
                  key: thing.id,
                  title: thing.name,
                  done: thing.done,
                  leading: [Check(h, { label: `${thing.name} is done`, checked: thing.done, onToggle: Msg.ToggledThing({ id: thing.id, done: !thing.done }) })],
                  trailing: [IconButton(h, { icon: "trash", label: `Remove ${thing.name}`, variant: "destructive", onPress: Msg.ClickedRemove({ id: thing.id }) })]
                }))
            }),
            Bar(h, { label: "Done", value: things.filter((thing) => thing.done).length, max: things.length })
          ]
        }),
        model.tab === "form" && Card(h, {
          children: [
            DateField(h, { label: "Day", value: model.day, onPick: ({ value }) => Msg.PickedDay({ value }) }),
            TimeField(h, { label: "Time", value: model.time, onPick: ({ value }) => Msg.PickedTime({ value }) }),
            Toggle(h, { label: "Remind everyone", checked: model.on, onToggle: ({ checked }) => Msg.ToggledOption({ checked }) }),
            Stepper(h, { label: "Seats", value: model.count, min: 0, max: 9, onChange: (value) => Msg.ChangedCount({ value }) }),
            Choice(h, { label: "Tip", value: String(model.count % 3), options: [{ value: "0", label: "0%" }, { value: "1", label: "10%" }, { value: "2", label: "15%" }], onPick: (value) => Msg.ChangedCount({ value: Number(value) }) })
          ]
        }),
        model.tab === "more" && h.p.class("rise text-sm").children(model.day === "" ? "No day yet" : dayText(model.day)),
        Button(h, { variant: "secondary", onPress: Msg.ClickedOpen() }).children("Open sheet"),
        Sheet(h, { open: model.open, title: "A sheet", onClose: Msg.ClosedSheet(), children: [TextField(h, { label: "Note", value: model.name, onInput: ({ value }) => Msg.UpdatedName({ value }) }), Button(h, { onPress: Msg.ClosedSheet() }).children("Done")] })
      ]
    })
  }
})
