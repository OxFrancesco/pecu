import { Avatar, Button, Empty, Form, Html, IconButton, List, Me, Num, Page, People, Row, Schema, Section, Sheet, table, TextField, Top, UiSchema } from "pecu"

const Wins = table("wins", { winner: Schema.String, winnerId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedAdd: {},
  UpdatedName: { value: Schema.String },
  SubmittedName: {},
  PickedWinner: { name: Schema.String, id: Schema.String },
  ClickedRemove: { id: Schema.String }
})

export default Html.component({
  name: "DartsScoreboard",
  model: Schema.Struct({ picking: Schema.Boolean, name: Schema.String }),
  message: Msg,
  queries: { wins: Wins.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ picking: false, name: "" }),
  update: {
    ClickedAdd: ($) => $.evolve({ picking: true }),
    ClosedAdd: ($) => $.evolve({ picking: false }),
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    PickedWinner: ($, { name, id }) =>
      $.evolve({ picking: false, name: "" }).run(Wins.add({ winner: name, winnerId: id })),
    SubmittedName: ($) => {
      const name = $.model.name.trim()
      return name === ""
        ? $.model
        : $.evolve({ picking: false, name: "" }).run(Wins.add({ winner: name, winnerId: "" }))
    },
    ClickedRemove: ($, { id }) => $.evolve({}).run(Wins.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const people = People.of(h.queries.people)
    const wins = Wins.rows(h.queries.wins)

    const keyOf = (row: { winner: string; winnerId: string }) =>
      row.winnerId !== "" ? row.winnerId : "name:" + row.winner

    const byKey = new Map<string, { key: string; name: string; count: number }>()
    for (const row of wins) {
      const key = keyOf(row)
      const found = byKey.get(key)
      if (found === undefined) byKey.set(key, { key, name: row.winner, count: 1 })
      else found.count += 1
    }
    const standings = [...byKey.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

    const top = standings[0]
    const leaders = top === undefined ? [] : standings.filter((entry) => entry.count === top.count)
    const most = top === undefined ? 0 : top.count

    const add = Button(h, { onPress: Msg.ClickedAdd() }).children("Add a round")

    return Page(h, {
      footer: wins.length === 0 ? undefined : [add],
      children: [
        top !== undefined && Top(h, {
          art: "bullseye",
          value: leaders.map((entry) => entry.name).join(", "),
          label: leaders.length > 1
            ? `lead with ${most} wins`
            : most === 1 ? "leads with 1 win" : `leads with ${most} wins`
        }),
        Section(h, {
          title: "Standings",
          children: [
            wins.length === 0
              ? Empty(h, { art: "bullseye", text: "Add who won the first round", action: [add] })
              : List(h, {
                label: "Standings",
                children: standings.map((entry) => Row(h, {
                  key: entry.key,
                  title: entry.key === me.id ? "You" : entry.name,
                  leading: [Avatar(h, { name: entry.name })],
                  bar: { value: entry.count, max: most },
                  trailing: [Num(h, { value: entry.count })]
                }))
              })
          ]
        }),
        wins.length > 0 && Section(h, {
          title: "Rounds",
          children: [
            List(h, {
              label: "Rounds",
              children: [...wins].reverse().map((row, index) => Row(h, {
                key: row.id,
                title: row.winnerId === me.id ? "You" : row.winner,
                detail: `Round ${wins.length - index}`,
                trailing: [
                  IconButton(h, { icon: "trash", label: `Remove round ${wins.length - index}`, variant: "destructive", onPress: Msg.ClickedRemove({ id: row.id }) })
                ]
              }))
            })
          ]
        }),
        Sheet(h, {
          open: model.picking,
          title: "Who won the round",
          onClose: Msg.ClosedAdd(),
          children: [
            people.length > 0 && List(h, {
              label: "People",
              children: people.map((person) => Row(h, {
                key: person.id,
                title: person.id === me.id ? "You" : person.name,
                leading: [Avatar(h, { name: person.name })],
                onPress: Msg.PickedWinner({ name: person.name, id: person.id })
              }))
            }),
            Form(h, {
              onSubmit: Msg.SubmittedName(),
              children: [
                TextField(h, {
                  label: "Someone not in the app",
                  value: model.name,
                  placeholder: "Name",
                  onInput: ({ value }) => Msg.UpdatedName({ value })
                }),
                Button(h, { type: "submit", disabled: model.name.trim() === "" }).children("Add win")
              ]
            })
          ]
        })
      ]
    })
  }
})
