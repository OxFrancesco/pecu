import { Arr, Avatar, Button, Check, Choice, Empty, Form, Html, IconButton, List, Me, money, Num, Page, People, Row, Schema, Section, Sheet, table, TextField, Top, toNumber, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String, price: Schema.Number })
// One row per person per item, so two people can share a dish.
const Shares = table("shares", { itemId: Schema.String, personId: Schema.String })
// One row for the whole bill: everyone tips the same percentage.
const Tip = table("tip", { percent: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedAdd: {},
  UpdatedName: { value: Schema.String },
  UpdatedPrice: { value: Schema.String },
  SubmittedItem: {},
  ToggledShare: { itemId: Schema.String },
  ClickedRemoveItem: { itemId: Schema.String },
  PickedTip: { value: Schema.String }
})

export default Html.component({
  name: "SplitTheBill",
  model: Schema.Struct({ adding: Schema.Boolean, name: Schema.String, price: Schema.String }),
  message: Msg,
  queries: { items: Items.live, shares: Shares.live, tip: Tip.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ adding: false, name: "", price: "" }),
  update: {
    ClickedAdd: ($) => $.evolve({ adding: true }),
    ClosedAdd: ($) => $.evolve({ adding: false }),
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedPrice: ($, { value }) => $.evolve({ price: value }),
    SubmittedItem: ($) =>
      $.model.name.trim() === ""
        ? $.model
        // The sheet stays open: a bill has more than one thing on it.
        : $.evolve({ name: "", price: "" }).run(Items.add({ name: $.model.name.trim(), price: toNumber($.model.price) })),
    ToggledShare: ($, { itemId }) => {
      const me = Me.of($.queries.me)
      const mine = Shares.rows($.queries.shares).find((share) => share.itemId === itemId && share.personId === me.id)
      return $.evolve({}).run(mine === undefined ? Shares.put(`${itemId}/${me.id}`, { itemId, personId: me.id }) : Shares.remove(mine.id))
    },
    ClickedRemoveItem: ($, { itemId }) => $.evolve({}).run(Items.remove(itemId)),
    PickedTip: ($, { value }) => $.evolve({}).run(Tip.put("tip", { percent: toNumber(value) }))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const shares = Shares.rows(h.queries.shares)
    const people = People.of(h.queries.people)
    const sharersOf = (itemId: string) => shares.filter((share) => share.itemId === itemId).map((share) => share.personId)
    // A dish is divided by everyone who ticked it. A tip or a discount goes on top of this sum: it never replaces it.
    const owes = (personId: string) =>
      items.reduce((sum, item) => {
        const sharers = sharersOf(item.id)
        return sharers.includes(personId) ? sum + item.price / sharers.length : sum
      }, 0)
    const total = items.reduce((sum, item) => sum + item.price, 0)
    const unclaimed = items.filter((item) => sharersOf(item.id).length === 0).reduce((sum, item) => sum + item.price, 0)
    const tipRow = Tip.rows(h.queries.tip)[0]
    const tipPercent = tipRow === undefined ? 0 : tipRow.percent
    const tipRate = 1 + tipPercent / 100
    // The tip goes on top of what each person owes, in proportion to what they had.
    const withTip = (personId: string) => owes(personId) * tipRate

    const add = Button(h, { onPress: Msg.ClickedAdd() }).children("Add a dish")

    return Page(h, {
      // While the list is empty the same button stands in the Empty.
      footer: items.length === 0 ? undefined : [add],
      children: [
        items.length > 0 && Top(h, {
          art: "receipt",
          label: "You owe",
          value: money(withTip(me.id)),
          detail: unclaimed > 0 ? `${money(unclaimed * tipRate)} is nobody's yet` : `The bill is ${money(total * tipRate)}`
        }),
        Section(h, {
          title: "Tick what you had",
          children: [
            items.length === 0
              ? Empty(h, { art: "pizza", text: "Add the first thing on the bill", action: [add] })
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
                      IconButton(h, { icon: "trash", label: `Remove ${item.name}`, variant: "destructive", onPress: Msg.ClickedRemoveItem({ itemId: item.id }) })
                    ]
                  })
                })
              })
          ]
        }),
        items.length > 0 && Choice(h, {
          label: "Tip",
          value: String(tipPercent),
          options: [
            { value: "0", label: "0%" },
            { value: "10", label: "10%" },
            { value: "15", label: "15%" }
          ],
          onPick: (value) => Msg.PickedTip({ value })
        }),
        items.length > 0 && people.length > 1 && Section(h, {
          title: "Everyone",
          children: [
            List(h, {
              label: "What each person owes",
              children: Arr.map(people, (person) =>
                Row(h, {
                  key: person.id,
                  title: person.id === me.id ? "You" : person.name,
                  leading: [Avatar(h, { name: person.name })],
                  trailing: [Num(h, { value: money(withTip(person.id)) })]
                }))
            })
          ]
        }),
        Sheet(h, {
          open: model.adding,
          title: "Add a dish",
          onClose: Msg.ClosedAdd(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedItem(),
              children: [
                TextField(h, { label: "Dish or drink", value: model.name, onInput: ({ value }) => Msg.UpdatedName({ value }) }),
                TextField(h, { label: "Price", kind: "money", value: model.price, placeholder: "12.50", onInput: ({ value }) => Msg.UpdatedPrice({ value }) }),
                Button(h, { type: "submit", disabled: model.name.trim() === "" }).children("Add")
              ]
            })
          ]
        })
      ]
    })
  }
})
