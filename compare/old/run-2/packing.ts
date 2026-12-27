import { AddBar, Check, Empty, Html, IconButton, List, Me, Page, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String })
// One row per person per thing, so two people can both take something on.
const Shares = table("shares", { itemId: Schema.String, personId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedItem: {},
  ToggledBring: { itemId: Schema.String },
  ClickedRemoveItem: { itemId: Schema.String }
})

export default Html.component({
  name: "CabinPacking",
  model: Schema.Struct({ draft: Schema.String }),
  message: Msg,
  queries: { items: Items.live, shares: Shares.live, me: Me.live }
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
      const mine = Shares.rows($.queries.shares).find((share) => share.itemId === itemId && share.personId === me.id)
      return $.evolve({}).run(
        mine === undefined
          ? Shares.put(`${itemId}/${me.id}`, { itemId, personId: me.id })
          : Shares.remove(mine.id)
      )
    },
    ClickedRemoveItem: ($, { itemId }) =>
      Shares.rows($.queries.shares)
        .filter((share) => share.itemId === itemId)
        .reduce((next, share) => next.run(Shares.remove(share.id)), $.evolve({}).run(Items.remove(itemId)))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const shares = Shares.rows(h.queries.shares)
    const bringersOf = (itemId: string) => shares.filter((share) => share.itemId === itemId)
    const unclaimed = items.filter((item) => bringersOf(item.id).length === 0)
    const mine = shares.filter((share) => share.personId === me.id && items.some((item) => item.id === share.itemId))
    // What nobody is bringing comes first, then what is taken on.
    const sorted = [...items].sort((a, b) => Number(bringersOf(a.id).length > 0) - Number(bringersOf(b.id).length > 0))

    return Page(h, {
      children: [
        items.length > 0 && Top(h, {
          art: "backpack",
          value: unclaimed.length > 0 ? String(unclaimed.length) : "All covered",
          label: unclaimed.length > 0 ? "nobody is bringing yet" : "every item has someone",
          detail: mine.length > 0 ? `You're bringing ${String(mine.length)}` : undefined
        }),
        Section(h, {
          title: "Things to bring",
          children: [
            items.length === 0
              ? Empty(h, { art: "luggage", text: "Add the first thing to bring" })
              : List(h, {
                label: "Things to bring",
                children: sorted.map((item) => {
                  const bringers = bringersOf(item.id)
                  const names = bringers.map((share) => share.personId === me.id ? "You" : share.byName)
                  return Row(h, {
                    key: item.id,
                    title: item.name,
                    detail: bringers.length === 0 ? "Nobody yet" : names.join(", "),
                    leading: [
                      Check(h, {
                        label: `I'm bringing ${item.name}`,
                        checked: bringers.some((share) => share.personId === me.id),
                        onToggle: Msg.ToggledBring({ itemId: item.id })
                      })
                    ],
                    trailing: [
                      IconButton(h, {
                        icon: "trash",
                        label: `Remove ${item.name}`,
                        variant: "destructive",
                        onPress: Msg.ClickedRemoveItem({ itemId: item.id })
                      })
                    ]
                  })
                })
              }),
            AddBar(h, {
              label: "Add something to bring",
              placeholder: "Sleeping bag",
              value: model.draft,
              onInput: ({ value }) => Msg.UpdatedDraft({ value }),
              onSubmit: Msg.SubmittedItem(),
              button: "Add"
            })
          ]
        })
      ]
    })
  }
})
