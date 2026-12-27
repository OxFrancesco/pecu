import { AddBar, Avatar, Button, Empty, Form, Html, IconButton, List, Me, Page, People, Row, Schema, Section, SelectField, Sheet, table, TextField, toNumber, Top, UiSchema } from "pecu"

const Players = table("players", { name: Schema.String })
const Matches = table("matches", { a: Schema.String, b: Schema.String, scoreA: Schema.Number, scoreB: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedAdd: {},
  UpdatedPlayerName: { value: Schema.String },
  SubmittedPlayer: {},
  PickedFirst: { value: Schema.String },
  PickedSecond: { value: Schema.String },
  UpdatedScoreA: { value: Schema.String },
  UpdatedScoreB: { value: Schema.String },
  SubmittedMatch: {},
  ClickedEditMatch: { id: Schema.String },
  ClosedEdit: {},
  UpdatedEditScoreA: { value: Schema.String },
  UpdatedEditScoreB: { value: Schema.String },
  SubmittedEdit: {},
  ClickedRemoveMatch: { id: Schema.String }
})

type MatchRow = { a: string; b: string; scoreA: number; scoreB: number }

type Standing = { name: string; played: number; won: number; lost: number; diff: number; pointsFor: number; pointsAgainst: number }

const standingsOf = (matches: ReadonlyArray<MatchRow>): ReadonlyArray<Standing> => {
  const tally = new Map<string, Standing>()
  const rowFor = (name: string): Standing => {
    const found = tally.get(name)
    if (found !== undefined) return found
    const created: Standing = { name, played: 0, won: 0, lost: 0, diff: 0, pointsFor: 0, pointsAgainst: 0 }
    tally.set(name, created)
    return created
  }
  for (const match of matches) {
    const a = rowFor(match.a)
    const b = rowFor(match.b)
    a.played += 1
    b.played += 1
    a.pointsFor += match.scoreA
    a.pointsAgainst += match.scoreB
    b.pointsFor += match.scoreB
    b.pointsAgainst += match.scoreA
    a.diff += match.scoreA - match.scoreB
    b.diff += match.scoreB - match.scoreA
    if (match.scoreA > match.scoreB) {
      a.won += 1
      b.lost += 1
    } else {
      b.won += 1
      a.lost += 1
    }
  }
  return [...tally.values()].sort((x, y) => y.won - x.won || y.diff - x.diff || x.played - y.played || x.name.localeCompare(y.name))
}

const keyOf = (name: string) => name.trim().toLowerCase()

export default Html.component({
  name: "TableTennisScores",
  model: Schema.Struct({
    adding: Schema.Boolean,
    a: Schema.String,
    b: Schema.String,
    scoreA: Schema.String,
    scoreB: Schema.String,
    playerName: Schema.String,
    editing: Schema.Boolean,
    editId: Schema.String,
    editScoreA: Schema.String,
    editScoreB: Schema.String
  }),
  message: Msg,
  queries: { players: Players.live, matches: Matches.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ adding: false, a: "", b: "", scoreA: "", scoreB: "", playerName: "", editing: false, editId: "", editScoreA: "", editScoreB: "" }),
  update: {
    ClickedAdd: ($) => {
      const existing = Players.rows($.queries.players)
      const me = Me.of($.queries.me)
      const people = People.of($.queries.people)
      const seeding = existing.length === 0
      const seedNames = seeding
        ? Array.from(new Set([me.name, ...people.map((person) => person.name)].map((name) => name.trim()).filter((name) => name !== "")))
        : []
      const keys = (seeding ? seedNames : existing.map((player) => keyOf(player.name)))
      return seedNames.reduce(
        (chain, name) => chain.run(Players.put(keyOf(name), { name })),
        $.evolve({
          adding: true,
          scoreA: "",
          scoreB: "",
          playerName: "",
          a: keys[0] ?? "",
          b: keys[1] ?? ""
        })
      )
    },
    ClosedAdd: ($) => $.evolve({ adding: false }),
    UpdatedPlayerName: ($, { value }) => $.evolve({ playerName: value }),
    SubmittedPlayer: ($) => {
      const name = $.model.playerName.trim()
      if (name === "") return $.model
      const key = keyOf(name)
      const a = $.model.a === "" ? key : $.model.a
      const b = $.model.b === "" && a !== key ? key : $.model.b
      return $.evolve({ playerName: "", a, b }).run(Players.put(key, { name }))
    },
    PickedFirst: ($, { value }) => $.evolve({ a: value }),
    PickedSecond: ($, { value }) => $.evolve({ b: value }),
    UpdatedScoreA: ($, { value }) => $.evolve({ scoreA: value }),
    UpdatedScoreB: ($, { value }) => $.evolve({ scoreB: value }),
    SubmittedMatch: ($) => {
      const { a, b } = $.model
      if (a === "" || b === "" || a === b) return $.model
      if ($.model.scoreA.trim() === "" || $.model.scoreB.trim() === "") return $.model
      const scoreA = toNumber($.model.scoreA)
      const scoreB = toNumber($.model.scoreB)
      if (Number.isNaN(scoreA) || Number.isNaN(scoreB) || scoreA < 0 || scoreB < 0 || scoreA === scoreB) return $.model
      const players = Players.rows($.queries.players)
      const nameOf = (key: string) => players.find((player) => keyOf(player.name) === key)?.name ?? key
      return $.evolve({ scoreA: "", scoreB: "" }).run(Matches.add({ a: nameOf(a), b: nameOf(b), scoreA, scoreB }))
    },
    ClickedEditMatch: ($, { id }) => {
      const match = Matches.rows($.queries.matches).find((row) => row.id === id)
      if (match === undefined) return $.model
      return $.evolve({
        editing: true,
        editId: id,
        editScoreA: String(match.scoreA),
        editScoreB: String(match.scoreB)
      })
    },
    ClosedEdit: ($) => $.evolve({ editing: false }),
    UpdatedEditScoreA: ($, { value }) => $.evolve({ editScoreA: value }),
    UpdatedEditScoreB: ($, { value }) => $.evolve({ editScoreB: value }),
    SubmittedEdit: ($) => {
      if ($.model.editId === "") return $.model
      if ($.model.editScoreA.trim() === "" || $.model.editScoreB.trim() === "") return $.model
      const scoreA = toNumber($.model.editScoreA)
      const scoreB = toNumber($.model.editScoreB)
      if (Number.isNaN(scoreA) || Number.isNaN(scoreB) || scoreA < 0 || scoreB < 0 || scoreA === scoreB) return $.model
      return $.evolve({ editing: false, editId: "" }).run(Matches.update($.model.editId, { scoreA, scoreB }))
    },
    ClickedRemoveMatch: ($, { id }) => $.evolve({}).run(Matches.remove(id))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const matches = Matches.rows(h.queries.matches)
    const players = Players.rows(h.queries.players)
    const standings = standingsOf(matches)
    const leader = standings[0]
    const options = players.map((player) => ({ value: keyOf(player.name), label: player.name }))
    const nameOfKey = (key: string) => players.find((player) => keyOf(player.name) === key)?.name ?? ""
    const shown = (name: string) => (keyOf(name) === keyOf(me.name) ? "You" : name)
    const scoreA = toNumber(model.scoreA)
    const scoreB = toNumber(model.scoreB)
    const canAdd = model.a !== "" && model.b !== "" && model.a !== model.b &&
      model.scoreA.trim() !== "" && model.scoreB.trim() !== "" &&
      !Number.isNaN(scoreA) && !Number.isNaN(scoreB) && scoreA !== scoreB
    const recent = [...matches].sort((x, y) => y.at - x.at)
    const editing = matches.find((match) => match.id === model.editId)
    const editA = toNumber(model.editScoreA)
    const editB = toNumber(model.editScoreB)
    const canEdit = editing !== undefined &&
      model.editScoreA.trim() !== "" && model.editScoreB.trim() !== "" &&
      !Number.isNaN(editA) && !Number.isNaN(editB) && editA >= 0 && editB >= 0 && editA !== editB
    const addButton = Button(h, { onPress: Msg.ClickedAdd() }).children("Add a match")
    const topWins = leader === undefined ? 0 : Math.max(1, leader.won)

    return Page(h, {
      footer: matches.length === 0 ? undefined : [addButton],
      children: [
        matches.length === 0
          ? Empty(h, { art: "ping pong", text: "Add the first match", action: [addButton] })
          : Top(h, {
            art: "trophy",
            value: shown(leader.name),
            label: `${shown(leader.name) === "You" ? "lead" : "leads"} with ${leader.won} ${leader.won === 1 ? "win" : "wins"}`,
            detail: matches.length === 1 ? "1 match played" : `${matches.length} matches played`
          }),
        matches.length > 0 && Section(h, {
          title: "Standings",
          children: [
            List(h, {
              label: "Standings",
              children: standings.map((row) =>
                Row(h, {
                  key: row.name,
                  title: shown(row.name),
                  detail: `${row.pointsFor} for, ${row.pointsAgainst} against`,
                  leading: [Avatar(h, { name: row.name })],
                  bar: { value: row.won, max: topWins },
                  trailing: [
                    h.span.class("text-sm font-mono tabular-nums").children(`${row.won} ${row.won === 1 ? "win" : "wins"}`)
                  ]
                }))
            })
          ]
        }),
        matches.length > 0 && Section(h, {
          title: "Matches",
          children: [
            List(h, {
              label: "Matches",
              children: recent.map((match) =>
                Row(h, {
                  key: match.id,
                  title: `${match.a} vs ${match.b}`,
                  detail: `${match.scoreA > match.scoreB ? match.a : match.b} won`,
                  trailing: [
                    h.span.class("text-sm font-mono tabular-nums").children(`${match.scoreA}–${match.scoreB}`),
                    IconButton(h, { icon: "edit", label: "Correct result", onPress: Msg.ClickedEditMatch({ id: match.id }) }),
                    IconButton(h, { icon: "trash", label: "Remove match", variant: "destructive", onPress: Msg.ClickedRemoveMatch({ id: match.id }) })
                  ]
                }))
            })
          ]
        }),
        Sheet(h, {
          key: "add",
          open: model.adding,
          title: "Add a match",
          onClose: Msg.ClosedAdd(),
          children: [
            AddBar(h, {
              label: "Add a player",
              value: model.playerName,
              placeholder: "Name",
              button: "Add",
              onInput: ({ value }) => Msg.UpdatedPlayerName({ value }),
              onSubmit: Msg.SubmittedPlayer()
            }),
            Form(h, {
              onSubmit: Msg.SubmittedMatch(),
              children: [
                SelectField(h, {
                  label: "First player",
                  value: model.a,
                  options,
                  onPick: ({ value }) => Msg.PickedFirst({ value })
                }),
                SelectField(h, {
                  label: "Second player",
                  value: model.b,
                  options,
                  onPick: ({ value }) => Msg.PickedSecond({ value })
                }),
                TextField(h, {
                  label: `${model.a === "" ? "First" : nameOfKey(model.a)} score`,
                  kind: "number",
                  value: model.scoreA,
                  onInput: ({ value }) => Msg.UpdatedScoreA({ value })
                }),
                TextField(h, {
                  label: `${model.b === "" ? "Second" : nameOfKey(model.b)} score`,
                  kind: "number",
                  value: model.scoreB,
                  onInput: ({ value }) => Msg.UpdatedScoreB({ value })
                }),
                Button(h, { type: "submit", disabled: !canAdd }).children("Add match")
              ]
            })
          ]
        }),
        Sheet(h, {
          key: "edit",
          open: model.editing,
          title: "Correct the result",
          onClose: Msg.ClosedEdit(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedEdit(),
              children: [
                TextField(h, {
                  label: editing === undefined ? "First player score" : `${editing.a} score`,
                  kind: "number",
                  value: model.editScoreA,
                  onInput: ({ value }) => Msg.UpdatedEditScoreA({ value })
                }),
                TextField(h, {
                  label: editing === undefined ? "Second player score" : `${editing.b} score`,
                  kind: "number",
                  value: model.editScoreB,
                  onInput: ({ value }) => Msg.UpdatedEditScoreB({ value })
                }),
                Button(h, { type: "submit", disabled: !canEdit }).children("Save result")
              ]
            })
          ]
        })
      ]
    })
  }
})
