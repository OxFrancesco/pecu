import { AddBar, Check, Empty, Html, IconButton, List, Me, Page, Row, Schema, table, Top, UiSchema } from "pecu"

const Items = table("items", { name: Schema.String })
// One row per thing, keyed by the thing: whoever ends up bringing it.
const Claims = table("claims", { itemId: Schema.String, personId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedItem: {},
  ToggledClaim: { itemId: Schema.String },
  ClickedRemove: { itemId: Schema.String }
})

export default Html.component({
  name: "CabinPacking",
  model: Schema.Struct({ draft: Schema.String }),
  message: Msg,
  queries: { items: Items.live, claims: Claims.live, me: Me.live }
}).make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedItem: ($) => {
      const name = $.model.draft.trim()
      return name === "" ? $.model : $.evolve({ draft: "" }).run(Items.add({ name }))
    },
    ToggledClaim: ($, { itemId }) => {
      const me = Me.of($.queries.me)
      const claim = Claims.rows($.queries.claims).find((row) => row.itemId === itemId)
      if (claim !== undefined && claim.personId === me.id) {
        return $.evolve({}).run(Claims.remove(claim.id))
      }
      // Taking something over from someone else replaces their row.
      return $.evolve({}).run(Claims.put(itemId, { itemId, personId: me.id }))
    },
    ClickedRemove: ($, { itemId }) => {
      const claim = Claims.rows($.queries.claims).find((row) => row.itemId === itemId)
      return claim === undefined
        ? $.evolve({}).run(Items.remove(itemId))
        : $.evolve({}).run(Items.remove(itemId)).run(Claims.remove(claim.id))
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const items = Items.rows(h.queries.items)
    const claims = Claims.rows(h.queries.claims)
    const claimOf = (itemId: string) => claims.find((row) => row.itemId === itemId)
    const unclaimed = items.filter((item) => claimOf(item.id) === undefined)
    const claimed = items.filter((item) => claimOf(item.id) !== undefined)
    const ordered = [...unclaimed, ...claimed]

    return Page(h, {
      children: [
        items.length > 0 && (
          unclaimed.length > 0
            ? Top(h, {
              art: "backpack",
              label: "still nobody's bringing",
              value: String(unclaimed.length),
              detail: claimed.length > 0 ? `${claimed.length} already taken` : undefined
            })
            : Top(h, {
              art: "party popper",
              label: "taken care of",
              value: "All set"
            })
        ),
        items.length === 0
          ? Empty(h, { art: "luggage", text: "Add the first thing to pack" })
          : List(h, {
            label: "Packing list",
            children: ordered.map((item) => {
              const claim = claimOf(item.id)
              const mine = claim !== undefined && claim.personId === me.id
              return Row(h, {
                key: item.id,
                title: item.name,
                detail: claim === undefined ? undefined : mine ? "You're bringing it" : `${claim.byName} is bringing it`,
                done: claim !== undefined,
                leading: [
                  Check(h, {
                    label: mine ? `Stop bringing ${item.name}` : `I'll bring ${item.name}`,
                    checked: claim !== undefined,
                    onToggle: Msg.ToggledClaim({ itemId: item.id })
                  })
                ],
                trailing: [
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
        AddBar(h, {
          label: "What to pack",
          value: model.draft,
          onInput: ({ value }) => Msg.UpdatedDraft({ value }),
          onSubmit: Msg.SubmittedItem(),
          button: "Add",
          placeholder: "Firewood, towels, coffee"
        })
      ]
    })
  }
})
