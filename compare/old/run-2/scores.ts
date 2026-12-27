import { AddBar, Avatar, Button, Empty, Html, IconButton, List, Me, Num, Page, People, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const Rounds = table("rounds", { winner: Schema.String })
const Extras = table("extras", { name: Schema.String })

const Msg = UiSchema.TaggedEnum({
  ClickedWinner: { name: Schema.String },
  UpdatedName: { value: Schema.String },
  SubmittedName: {},
  ClickedRemoveRound: { id: Schema.String }
})

export default Html.component({
  name: "DartsScoreboard",
  model: Schema.Struct({ name: Schema.String }),
  message: Msg,
  queries: { rounds: Rounds.live, extras: Extras.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ name: "" }),
  update: {
    ClickedWinner: ($, { name }) => $.evolve({}).run(Rounds.add({ winner: name })),
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedName: ($) => {
      const name = $.model.name.trim()
      if (name === "") return $.model
      const joined = People.of($.queries.people)
      const extras = Extras.rows($.queries.extras)
      const known = joined.some((person) => person.name === name) || extras.some((extra) => extra.name === name)
      return known ? $.evolve({ name: "" }) : $.evolve({ name: "" }).run(Extras.add({ name }))
    },
    ClickedRemoveRound: ($, { id }) => $.evolve({}).run(Rounds.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const joined = People.of(h.queries.people)
    const extras = Extras.rows(h.queries.extras)
    const rounds = Rounds.rows(h.queries.rounds)

    const seen = new Set<string>()
    const names: string[] = []
    for (const person of joined) {
      if (!seen.has(person.name)) {
        seen.add(person.name)
        names.push(person.name)
      }
    }
    for (const extra of extras) {
      const name = extra.name.trim()
      if (name !== "" && !seen.has(name)) {
        seen.add(name)
        names.push(name)
      }
    }
    for (const round of rounds) {
      if (!seen.has(round.winner)) {
        seen.add(round.winner)
        names.push(round.winner)
      }
    }

    const shown = (name: string) => (name === me.name ? "You" : name)
    const winsOf = (name: string) => rounds.filter((round) => round.winner === name).length
    const board = [...names]
      .map((name) => ({ name, wins: winsOf(name) }))
      .sort((a, b) => b.wins - a.wins || a.name.localeCompare(b.name))

    const top = board[0]
    const leaders = top === undefined ? [] : board.filter((person) => person.wins === top.wins && person.wins > 0)

    const winnerButtons = names.map((name) =>
      Button(h, { onPress: Msg.ClickedWinner({ name }), variant: "secondary" }).key(name).children(shown(name)))

    const addPlayer = AddBar(h, {
      label: "Add a player",
      value: model.name,
      onInput: ({ value }) => Msg.UpdatedName({ value }),
      onSubmit: Msg.SubmittedName(),
      button: "Add",
      placeholder: "Name"
    })

    const roundRows = rounds
      .map((round, index) => ({ round, number: index + 1 }))
      .reverse()
      .map(({ round, number }) =>
        Row(h, {
          key: round.id,
          title: shown(round.winner),
          detail: `Round ${number}`,
          trailing: [
            IconButton(h, { icon: "trash", label: `Remove round ${number}`, variant: "destructive", onPress: Msg.ClickedRemoveRound({ id: round.id }) })
          ]
        }))

    return Page(h, {
      children: [
        rounds.length > 0 && top !== undefined && (leaders.length === 1
          ? Top(h, {
            art: "bullseye",
            value: top.name,
            label: top.wins === 1 ? "leads with 1 win" : `leads with ${top.wins} wins`
          })
          : Top(h, {
            art: "bullseye",
            value: String(top.wins),
            label: top.wins === 1 ? "win each" : "wins each",
            detail: leaders.map((person) => shown(person.name)).join(", ")
          })),
        rounds.length === 0
          ? Section(h, {
            children: [
              Empty(h, { art: "bullseye", text: "Tap who won the first round", action: winnerButtons }),
              addPlayer
            ]
          })
          : Section(h, {
            title: "Who won this round?",
            children: [
              h.div.class("flex flex-wrap gap-3").children(winnerButtons),
              addPlayer
            ]
          }),
        rounds.length > 0 && top !== undefined && Section(h, {
          title: "Who is on top",
          children: [
            List(h, {
              label: "Standings",
              children: board.map((person) =>
                Row(h, {
                  key: person.name,
                  title: shown(person.name),
                  leading: [Avatar(h, { name: person.name })],
                  trailing: [Num(h, { value: person.wins })],
                  bar: { value: person.wins, max: Math.max(1, top.wins) }
                }))
            })
          ]
        }),
        rounds.length > 0 && Section(h, {
          title: "Rounds",
          children: [
            List(h, { label: "Every round", children: roundRows })
          ]
        })
      ]
    })
  }
})
