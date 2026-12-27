import { AddBar, Check, Empty, Html, IconButton, List, Me, Page, Row, Schema, Section, Top, table, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String, taken: Schema.Boolean, takenBy: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  SubmittedItem: {},
  ToggledTaken: { id: Schema.String },
  ClickedRemove: { id: Schema.String }
})

export default Html.component({
  name: "ListaSpesa",
  model: Schema.Struct({ name: Schema.String }),
  message: Msg,
  queries: { items: Items.live, me: Me.live }
}).make({
  init: () => ({ name: "" }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedItem: ($) => {
      const name = $.model.name.trim()
      return name === "" ? $.model : $.evolve({ name: "" }).run(Items.add({ name, taken: false, takenBy: "" }))
    },
    ToggledTaken: ($, { id }) => {
      const row = Items.rows($.queries.items).find((item) => item.id === id)
      if (row === undefined) return $.model
      return $.evolve({}).run(
        Items.update(id, row.taken ? { taken: false, takenBy: "" } : { taken: true, takenBy: Me.of($.queries.me).name })
      )
    },
    ClickedRemove: ($, { id }) => $.evolve({}).run(Items.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const toGet = items.filter((item) => !item.taken)
    const inCart = items.filter((item) => item.taken)

    const addBar = AddBar(h, {
      label: "Aggiungi alla lista",
      value: model.name,
      placeholder: "Latte",
      button: "Aggiungi",
      onInput: ({ value }) => Msg.UpdatedName({ value }),
      onSubmit: Msg.SubmittedItem()
    })

    return Page(h, {
      children: [
        items.length === 0
          ? Empty(h, { art: "shopping cart", text: "Aggiungi la prima cosa che manca" })
          : Top(h, {
            art: toGet.length === 0 ? "party popper" : "shopping cart",
            value: toGet.length === 0 ? "Fatto" : String(toGet.length),
            label: toGet.length === 0 ? "hai preso tutto" : toGet.length === 1 ? "cosa da prendere" : "cose da prendere"
          }),

        items.length > 0 && Section(h, {
          title: "Da prendere",
          children: [
            toGet.length === 0
              ? Empty(h, { art: "shopping bags", text: "Il carrello è pieno, aggiungi altro" })
              : List(h, {
                label: "Da prendere",
                children: toGet.map((item) => Row(h, {
                  key: item.id,
                  title: item.name,
                  detail: item.by === me.id ? "Aggiunto da te" : "Aggiunto da " + item.byName,
                  leading: [Check(h, { label: "Segna " + item.name + " come preso", checked: false, onToggle: Msg.ToggledTaken({ id: item.id }) })],
                  onPress: Msg.ToggledTaken({ id: item.id }),
                  trailing: [IconButton(h, { icon: "trash", label: "Togli " + item.name, variant: "destructive", onPress: Msg.ClickedRemove({ id: item.id }) })]
                }))
              })
          ]
        }),

        items.length === 0 ? addBar : addBar,

        inCart.length > 0 && Section(h, {
          title: "Nel carrello",
          children: [
            List(h, {
              label: "Nel carrello",
              children: inCart.map((item) => Row(h, {
                key: item.id,
                title: item.name,
                detail: item.takenBy === "" ? undefined : "Preso da " + (item.takenBy === me.name ? "te" : item.takenBy),
                done: true,
                leading: [Check(h, { label: "Segna " + item.name + " come da riprendere", checked: true, onToggle: Msg.ToggledTaken({ id: item.id }) })],
                onPress: Msg.ToggledTaken({ id: item.id }),
                trailing: [IconButton(h, { icon: "trash", label: "Togli " + item.name, variant: "destructive", onPress: Msg.ClickedRemove({ id: item.id }) })]
              }))
            })
          ]
        })
      ]
    })
  }
})
