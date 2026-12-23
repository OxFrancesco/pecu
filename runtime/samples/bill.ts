import { AddBar, Arr, Avatar, Card, Check, Empty, Html, IconButton, List, Me, money, Num, Page, People, Row, Schema, Section, Stat, table, TextField, toNumber, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String, price: Schema.Number })
// One row per person per item, so two people can share a dish.
const Shares = table("shares", { itemId: Schema.String, personId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedPrice: { value: Schema.String },
  SubmittedItem: {},
  ToggledShare: { itemId: Schema.String },
  ClickedRemoveItem: { itemId: Schema.String }
})

export default Html.component({
  name: "SplitTheBill",
  model: Schema.Struct({ name: Schema.String, price: Schema.String }),
  message: Msg,
  queries: { items: Items.live, shares: Shares.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ name: "", price: "" }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedPrice: ($, { value }) => $.evolve({ price: value }),
    SubmittedItem: ($) =>
      $.model.name.trim() === ""
        ? $.model
        : $.evolve({ name: "", price: "" }).run(Items.add({ name: $.model.name.trim(), price: toNumber($.model.price) })),
    ToggledShare: ($, { itemId }) => {
      const me = Me.of($.queries.me)
      const mine = Shares.rows($.queries.shares).find((share) => share.itemId === itemId && share.personId === me.id)
      return $.evolve({}).run(mine === undefined ? Shares.put(`${itemId}/${me.id}`, { itemId, personId: me.id }) : Shares.remove(mine.id))
    },
    ClickedRemoveItem: ($, { itemId }) => $.evolve({}).run(Items.remove(itemId))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const shares = Shares.rows(h.queries.shares)
    const people = People.of(h.queries.people)
    const sharersOf = (itemId: string) => shares.filter((share) => share.itemId === itemId).map((share) => share.personId)
    const owes = (personId: string) =>
      items.reduce((sum, item) => {
        const sharers = sharersOf(item.id)
        return sharers.includes(personId) ? sum + item.price / sharers.length : sum
      }, 0)
    const total = items.reduce((sum, item) => sum + item.price, 0)
    const unclaimed = items.filter((item) => sharersOf(item.id).length === 0).reduce((sum, item) => sum + item.price, 0)

    return Page(h, {
      children: [
        h.div.class("flex gap-4").children(
          Stat(h, { label: "You owe", value: money(owes(me.id)) }),
          Stat(h, { label: unclaimed > 0 ? "Nobody's yet" : "Total", value: money(unclaimed > 0 ? unclaimed : total) })
        ),
        Section(h, {
          title: "Tick what you had",
          children: [
            items.length === 0
              ? Empty(h, { art: "receipt", text: "Add the first thing on the bill" })
              : List(h, {
                label: "The bill",
                children: items.map((item) => {
                  const sharers = sharersOf(item.id)
                  const names = people.filter((person) => sharers.includes(person.id)).map((person) => person.name)
                  return Row(h, {
                    key: item.id,
                    title: item.name,
                    detail: names.join(", "),
                    leading: [Check(h, { label: `I had ${item.name}`, checked: sharers.includes(me.id), onToggle: Msg.ToggledShare({ itemId: item.id }) })],
                    trailing: [
                      Num(h, { value: money(item.price) }),
                      IconButton(h, { icon: "trash", label: `Remove ${item.name}`, onPress: Msg.ClickedRemoveItem({ itemId: item.id }) })
                    ]
                  })
                })
              }),
            Card(h, {
              children: [
                TextField(h, { label: "Price", kind: "money", value: model.price, placeholder: "12.50", onInput: ({ value }) => Msg.UpdatedPrice({ value }) }),
                AddBar(h, { label: "Dish or drink", value: model.name, button: "Add", onInput: ({ value }) => Msg.UpdatedName({ value }), onSubmit: Msg.SubmittedItem() })
              ]
            })
          ]
        }),
        people.length > 1 && Section(h, {
          title: "Everyone",
          children: [
            List(h, {
              label: "What each person owes",
              children: Arr.map(people, (person) =>
                Row(h, {
                  key: person.id,
                  title: person.name,
                  leading: [Avatar(h, { name: person.name })],
                  trailing: [Num(h, { value: money(owes(person.id)) })]
                }))
            })
          ]
        })
      ]
    })
  }
})
