import { AddBar, Button, Check, Empty, Html, IconButton, List, Me, Page, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String, taken: Schema.Boolean, takenBy: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedItem: {},
  ToggledItem: { itemId: Schema.String },
  ClickedRemoveItem: { itemId: Schema.String },
  ClickedClearTaken: {}
})

export default Html.component({
  name: "ShoppingList",
  model: Schema.Struct({ draft: Schema.String }),
  message: Msg,
  queries: { items: Items.live, me: Me.live }
}).make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedItem: ($) => {
      const names = $.model.draft.split(/,| e /i).map((part) => part.trim()).filter((part) => part !== "")
      return names.length === 0
        ? $.model
        : names.reduce((next, name) => next.run(Items.add({ name, taken: false, takenBy: "" })), $.evolve({ draft: "" }))
    },
    ToggledItem: ($, { itemId }) => {
      const row = Items.rows($.queries.items).find((item) => item.id === itemId)
      if (row === undefined) return $.model
      return $.evolve({}).run(
        row.taken
          ? Items.update(itemId, { taken: false, takenBy: "" })
          : Items.update(itemId, { taken: true, takenBy: Me.of($.queries.me).name })
      )
    },
    ClickedRemoveItem: ($, { itemId }) => $.evolve({}).run(Items.remove(itemId)),
    ClickedClearTaken: ($) =>
      Items.rows($.queries.items)
        .filter((item) => item.taken)
        .reduce((next, item) => next.run(Items.remove(item.id)), $.evolve({}))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const rows = Items.rows(h.queries.items)
    const missing = rows.filter((row) => !row.taken)
    const taken = rows.filter((row) => row.taken)
    const ordered = [...missing, ...taken]

    const add = AddBar(h, {
      label: "Cosa manca",
      value: model.draft,
      placeholder: "Latte, pane, 2 kg di pasta",
      button: "Aggiungi",
      onInput: ({ value }) => Msg.UpdatedDraft({ value }),
      onSubmit: Msg.SubmittedItem()
    })

    return Page(h, {
      children: [
        rows.length > 0 && Top(h, {
          art: "shopping cart",
          value: missing.length === 0 ? "Fatto" : String(missing.length),
          label: missing.length === 0 ? "hai preso tutto" : missing.length === 1 ? "cosa da prendere" : "cose da prendere",
          detail: taken.length > 0 ? `${taken.length} nel carrello` : undefined
        }),
        rows.length === 0
          ? Empty(h, { art: "shopping cart", text: "Aggiungi la prima cosa che manca" })
          : Section(h, {
            title: "La lista",
            action: taken.length > 0
              ? [Button(h, { size: "sm", variant: "secondary", onPress: Msg.ClickedClearTaken() }).children("Togli quelle prese")]
              : undefined,
            children: [
              List(h, {
                label: "La lista della spesa",
                children: ordered.map((row) =>
                  Row(h, {
                    key: row.id,
                    title: row.name,
                    detail: row.taken ? (row.takenBy === me.name ? "Preso da te" : `Preso da ${row.takenBy}`) : undefined,
                    done: row.taken,
                    leading: [Check(h, { label: row.name, checked: row.taken, onToggle: Msg.ToggledItem({ itemId: row.id }) })],
                    trailing: [IconButton(h, { icon: "trash", label: `Togli ${row.name}`, variant: "destructive", onPress: Msg.ClickedRemoveItem({ itemId: row.id }) })]
                  }))
              })
            ]
          }),
        add
      ]
    })
  }
})
