import { AddBar, Button, Empty, Html, IconButton, List, Me, Page, People, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String })
// One row per person per thing, so two people can both say they bring it.
const Brings = table("brings", { itemId: Schema.String, personId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedItem: {},
  ToggledBring: { itemId: Schema.String },
  ClickedRemove: { itemId: Schema.String }
})

export default Html.component({
  name: "CampingPackingList",
  model: Schema.Struct({ draft: Schema.String }),
  message: Msg,
  queries: { items: Items.live, brings: Brings.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedItem: ($) => {
      const name = $.model.draft.trim()
      return name === "" ? $.model : $.evolve({ draft: "" }).run(Items.add({ name }))
    },
    ToggledBring: ($, { itemId }) => {
      const me = Me.of($.queries.me)
      const mine = Brings.rows($.queries.brings).find((row) => row.itemId === itemId && row.personId === me.id)
      return $.evolve({}).run(mine === undefined ? Brings.put(`${itemId}/${me.id}`, { itemId, personId: me.id }) : Brings.remove(mine.id))
    },
    ClickedRemove: ($, { itemId }) => $.evolve({}).run(Items.remove(itemId))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const brings = Brings.rows(h.queries.brings)
    const people = People.of(h.queries.people)

    const bringersOf = (itemId: string) => brings.filter((row) => row.itemId === itemId).map((row) => row.personId)
    const mineCount = items.filter((item) => bringersOf(item.id).includes(me.id)).length
    const unclaimed = items.filter((item) => bringersOf(item.id).length === 0).length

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
            ? `${String(unclaimed)} ${unclaimed === 1 ? "thing" : "things"} still nobody's`
            : "Everything has someone"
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
                  const names = people.filter((person) => bringers.includes(person.id)).map((person) => person.id === me.id ? "You" : person.name)
                  const mine = bringers.includes(me.id)
                  return Row(h, {
                    key: item.id,
                    title: item.name,
                    detail: names.length > 0 ? names.join(", ") : "Nobody yet",
                    selected: mine,
                    trailing: [
                      Button(h, {
                        variant: "secondary",
                        size: "sm",
                        onPress: Msg.ToggledBring({ itemId: item.id })
                      }).children(mine ? "Bringing" : "I'll bring"),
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
            addBar
          ]
        })
      ]
    })
  }
})
