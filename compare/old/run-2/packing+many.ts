import { AddBar, Effect, Empty, Html, IconButton, List, Me, Page, People, Row, Schema, Section, Sheet, Stepper, table, Top, UiSchema } from "pecu"

const Items = table("items", {
  name: Schema.String,
  // Defaults to 1 for rows saved before there was a count.
  needed: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1)))
})
// One row per person per thing, so two people can both say they bring it.
const Brings = table("brings", {
  itemId: Schema.String,
  personId: Schema.String,
  quantity: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1)))
})

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  UpdatedNeed: { value: Schema.Number },
  SubmittedItem: {},
  ChangedQuantity: { itemId: Schema.String, value: Schema.Number },
  ChangedNeed: { itemId: Schema.String, value: Schema.Number },
  ClickedEdit: { itemId: Schema.String },
  ClosedEdit: {},
  ClickedRemove: { itemId: Schema.String }
})

export default Html.component({
  name: "CampingPackingList",
  model: Schema.Struct({ draft: Schema.String, need: Schema.Number, editingId: Schema.NullOr(Schema.String) }),
  message: Msg,
  queries: { items: Items.live, brings: Brings.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ draft: "", need: 1, editingId: null }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    UpdatedNeed: ($, { value }) => $.evolve({ need: value }),
    SubmittedItem: ($) => {
      const name = $.model.draft.trim()
      return name === ""
        ? $.model
        : $.evolve({ draft: "", need: 1 }).run(Items.add({ name, needed: $.model.need }))
    },
    ChangedQuantity: ($, { itemId, value }) => {
      const me = Me.of($.queries.me)
      const mine = Brings.rows($.queries.brings).find((row) => row.itemId === itemId && row.personId === me.id)
      if (value <= 0) {
        return mine === undefined ? $.model : $.evolve({}).run(Brings.remove(mine.id))
      }
      return $.evolve({}).run(Brings.put(`${itemId}/${me.id}`, { itemId, personId: me.id, quantity: value }))
    },
    ChangedNeed: ($, { itemId, value }) => $.evolve({}).run(Items.update(itemId, { needed: value })),
    ClickedEdit: ($, { itemId }) => $.evolve({ editingId: itemId }),
    ClosedEdit: ($) => $.evolve({ editingId: null }),
    ClickedRemove: ($, { itemId }) => $.evolve({}).run(Items.remove(itemId))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const brings = Brings.rows(h.queries.brings)
    const people = People.of(h.queries.people)

    const bringersOf = (itemId: string) => brings.filter((row) => row.itemId === itemId)
    const quantityOf = (itemId: string, personId: string) =>
      bringersOf(itemId).filter((row) => row.personId === personId).reduce((sum, row) => sum + row.quantity, 0)
    const broughtOf = (itemId: string) => bringersOf(itemId).reduce((sum, row) => sum + row.quantity, 0)
    const mineCount = items.filter((item) => quantityOf(item.id, me.id) > 0).length
    const short = items.filter((item) => broughtOf(item.id) < item.needed)
    const shortfall = short.filter((item) => broughtOf(item.id) === 0).length
    const shortText =
      short.length === 0
        ? "Everything's covered"
        : short.length === 1
          ? `${String(short[0]!.needed - broughtOf(short[0]!.id))} more ${short[0]!.name} needed`
          : `${String(short.length)} things still short`
    const unclaimed = shortfall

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
          detail: shortText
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
                  const names = people
                    .filter((person) => bringers.some((row) => row.personId === person.id))
                    .map((person) => {
                      const count = quantityOf(item.id, person.id)
                      const who = person.id === me.id ? "You" : person.name
                      return count > 1 ? `${who} ×${String(count)}` : who
                    })
                  const mineQuantity = quantityOf(item.id, me.id)
                  const brought = broughtOf(item.id)
                  const who = names.length > 0 ? names.join(", ") : "Nobody yet"
                  return Row(h, {
                    key: item.id,
                    title: item.name,
                    detail: `Need ${String(item.needed)} · ${who}`,
                    selected: mineQuantity > 0,
                    bar: { value: Math.min(brought, item.needed), max: item.needed },
                    onPress: Msg.ClickedEdit({ itemId: item.id }),
                    trailing: [
                      Stepper(h, {
                        label: `How many of ${item.name} you bring`,
                        value: mineQuantity,
                        min: 0,
                        max: item.needed,
                        compact: true,
                        onChange: (value) => Msg.ChangedQuantity({ itemId: item.id, value })
                      }),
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
            Stepper(h, {
              label: "How many we need",
              value: model.need,
              min: 1,
              max: 99,
              onChange: (value) => Msg.UpdatedNeed({ value })
            })
          ]
        }),
        Sheet(h, {
          open: model.editingId !== null,
          title: "How many we need",
          onClose: Msg.ClosedEdit(),
          children: (() => {
            const editing = items.find((item) => item.id === model.editingId)
            if (editing === undefined) return []
            return [
              Stepper(h, {
                label: `How many of ${editing.name} we need`,
                value: editing.needed,
                min: 1,
                max: 99,
                onChange: (value) => Msg.ChangedNeed({ itemId: editing.id, value })
              })
            ]
          })()
        })
      ]
    })
  }
})
