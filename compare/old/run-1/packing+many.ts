import { AddBar, Button, Effect, Empty, Html, IconButton, List, Me, Num, Page, People, Row, Schema, Section, Stepper, table, Top, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String, need: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))) })
// One row per person per thing, so two people can both say they bring it.
const Brings = table("brings", { itemId: Schema.String, personId: Schema.String, count: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))) })

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  ChangedNeed: { value: Schema.Number },
  SubmittedItem: {},
  ToggledBring: { itemId: Schema.String },
  ChangedMyCount: { itemId: Schema.String, count: Schema.Number },
  ClickedRemove: { itemId: Schema.String }
})

export default Html.component({
  name: "CampingPackingList",
  model: Schema.Struct({ draft: Schema.String, need: Schema.Number }),
  message: Msg,
  queries: { items: Items.live, brings: Brings.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ draft: "", need: 1 }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    ChangedNeed: ($, { value }) => $.evolve({ need: value }),
    SubmittedItem: ($) => {
      const name = $.model.draft.trim()
      return name === "" ? $.model : $.evolve({ draft: "", need: 1 }).run(Items.add({ name, need: $.model.need }))
    },
    ToggledBring: ($, { itemId }) => {
      const me = Me.of($.queries.me)
      const mine = Brings.rows($.queries.brings).find((row) => row.itemId === itemId && row.personId === me.id)
      return $.evolve({}).run(mine === undefined ? Brings.put(`${itemId}/${me.id}`, { itemId, personId: me.id, count: 1 }) : Brings.remove(mine.id))
    },
    ChangedMyCount: ($, { itemId, count }) => {
      const me = Me.of($.queries.me)
      const existing = Brings.rows($.queries.brings).find((row) => row.itemId === itemId && row.personId === me.id)
      if (count <= 0) {
        return existing === undefined ? $.model : $.evolve({}).run(Brings.remove(existing.id))
      }
      return $.evolve({}).run(Brings.put(`${itemId}/${me.id}`, { itemId, personId: me.id, count }))
    },
    ClickedRemove: ($, { itemId }) => $.evolve({}).run(Items.remove(itemId))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const brings = Brings.rows(h.queries.brings)
    const people = People.of(h.queries.people)

    const bringersOf = (itemId: string) => brings.filter((row) => row.itemId === itemId)
    const broughtOf = (itemId: string) => bringersOf(itemId).reduce((sum, row) => sum + row.count, 0)
    const mineOf = (itemId: string) => bringersOf(itemId).filter((row) => row.personId === me.id).reduce((sum, row) => sum + row.count, 0)
    const mineCount = items.reduce((sum, item) => sum + mineOf(item.id), 0)
    const unclaimed = items.reduce((sum, item) => sum + Math.max(0, item.need - broughtOf(item.id)), 0)

    const addBar = AddBar(h, {
      label: "Thing to pack",
      value: model.draft,
      onInput: ({ value }) => Msg.UpdatedDraft({ value }),
      onSubmit: Msg.SubmittedItem(),
      button: "Add",
      placeholder: "Tent poles"
    })

    return Page(h, {
      children: [
        items.length > 0 && Top(h, {
          art: "backpack",
          label: "You're bringing",
          value: String(mineCount),
          detail: unclaimed > 0
            ? `${String(unclaimed)} still needed`
            : "Everything is covered"
        }),
        Section(h, {
          title: "What we pack",
          children: [
            items.length === 0
              ? Empty(h, { art: "tent", text: "Add the first thing to pack" })
              : List(h, {
                label: "Packing list",
                children: items.map((item) => {
                  const bringers = bringersOf(item.id)
                  const brought = broughtOf(item.id)
                  const mine = mineOf(item.id)
                  const names = people
                    .filter((person) => bringers.some((row) => row.personId === person.id))
                    .map((person) => {
                      const count = bringers.filter((row) => row.personId === person.id).reduce((sum, row) => sum + row.count, 0)
                      return `${person.id === me.id ? "You" : person.name} ${String(count)}`
                    })
                  return Row(h, {
                    key: item.id,
                    title: item.name,
                    detail: names.length > 0 ? names.join(", ") : "Nobody yet",
                    selected: mine > 0,
                    done: brought >= item.need,
                    bar: { value: Math.min(brought, item.need), max: item.need },
                    trailing: [
                      Num(h, { value: `${String(brought)}/${String(item.need)}` }),
                      mine > 0
                        ? Stepper(h, {
                          label: `How many ${item.name} you bring`,
                          compact: true,
                          value: mine,
                          min: 0,
                          max: item.need,
                          onChange: (count) => Msg.ChangedMyCount({ itemId: item.id, count })
                        })
                        : Button(h, {
                          variant: "secondary",
                          size: "sm",
                          onPress: Msg.ToggledBring({ itemId: item.id })
                        }).children("I'll bring"),
                      IconButton(h, {
                        icon: "trash",
                        label: `Remove ${item.name}`,
                        variant: "destructive",
                        onPress: Msg.ClickedRemove({ itemId: item.id })
                      })
                    ]
                  })
                })
              }),
            addBar,
            Stepper(h, { label: "How many we need", value: model.need, min: 1, onChange: (value) => Msg.ChangedNeed({ value }) })
          ]
        })
      ]
    })
  }
})
