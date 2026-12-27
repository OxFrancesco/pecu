import { AddBar, Avatar, Button, Empty, Form, Html, IconButton, List, Me, Num, Page, People, Row, Schema, Section, Sheet, table, TextField, toNumber, Top, UiSchema } from "pecu"

const PlayerNames = table("players", { name: Schema.String })
// A whole round is one row, so when two people start it at once there is still only one draw. Players are in it by id.
const Pair = Schema.Struct({ a1: Schema.String, a2: Schema.String, b1: Schema.String, b2: Schema.String })
const Rounds = table("rounds", { number: Schema.Number, pairs: Schema.Array(Pair) })
// One row for each match that has been played.
const Scores = table("scores", { number: Schema.Number, court: Schema.Number, sa: Schema.Number, sb: Schema.Number })
/** One row holds about this many. */
const MOST_COURTS = 16

const Msg = UiSchema.TaggedEnum({
  UpdatedNewName: { value: Schema.String },
  SubmittedNewPlayer: {},
  ClickedRemovePlayer: { id: Schema.String },
  ClickedNewRound: {},
  ClickedMatch: { id: Schema.String },
  ClosedScore: {},
  UpdatedSa: { value: Schema.String },
  UpdatedSb: { value: Schema.String },
  SubmittedScore: {}
})

type Named = { readonly id: string; readonly name: string }
type Player = Named & { readonly removable: boolean }

/** Everyone who joined and everyone typed in by hand. Someone typed in who joins later under that name is one player: `idOf` says which. */
const rosterOf = (people: ReadonlyArray<Named>, added: ReadonlyArray<Named>) => {
  const players: Array<Player> = people.map((p) => ({ id: p.id, name: p.name.trim(), removable: false }))
  const same = new Map<string, string>()
  for (const row of added) {
    const name = row.name.trim()
    const known = players.find((p) => p.name.toLowerCase() === name.toLowerCase())
    if (known !== undefined) same.set(row.id, known.id)
    else if (name !== "") players.push({ id: row.id, name, removable: true })
  }
  return { players, idOf: (id: string) => same.get(id) ?? id }
}

type Match = { id: string; number: number; court: number; a1: string; a2: string; b1: string; b2: string; sa: number; sb: number; done: boolean }
const matchesOf = (
  rounds: ReadonlyArray<{ number: number; pairs: ReadonlyArray<{ a1: string; a2: string; b1: string; b2: string }> }>,
  scores: ReadonlyArray<{ number: number; court: number; sa: number; sb: number }>,
  idOf: (id: string) => string
): ReadonlyArray<Match> =>
  rounds.flatMap(({ number, pairs }) => pairs.map((pair, court) => {
    const score = scores.find((one) => one.number === number && one.court === court)
    return {
      id: `${number}/${court}`, number, court, a1: idOf(pair.a1), a2: idOf(pair.a2), b1: idOf(pair.b1), b2: idOf(pair.b2),
      sa: score?.sa ?? 0, sb: score?.sb ?? 0, done: score !== undefined
    }
  }))

const WIN_POINTS = 3

export default Html.component({
  name: "PadelTournament",
  model: Schema.Struct({
    newName: Schema.String,
    scoring: Schema.Boolean,
    matchId: Schema.String,
    sa: Schema.String,
    sb: Schema.String
  }),
  message: Msg,
  queries: {
    players: PlayerNames.live,
    rounds: Rounds.live,
    scores: Scores.live,
    me: Me.live,
    people: People.live
  }
}).make({
  init: () => ({ newName: "", scoring: false, matchId: "", sa: "", sb: "" }),
  update: {
    UpdatedNewName: ($, { value }) => $.evolve({ newName: value }),
    SubmittedNewPlayer: ($) => {
      const name = $.model.newName.trim()
      if (name === "") return $.model
      const known = rosterOf(People.of($.queries.people), PlayerNames.rows($.queries.players)).players
      if (known.some((p) => p.name.toLowerCase() === name.toLowerCase())) return $.evolve({ newName: "" })
      return $.evolve({ newName: "" }).run(PlayerNames.add({ name }))
    },
    ClickedRemovePlayer: ($, { id }) => $.evolve({}).run(PlayerNames.remove(id)),
    ClickedNewRound: ($) => {
      const { players } = rosterOf(People.of($.queries.people), PlayerNames.rows($.queries.players))
      if (players.length < 4) return $.model
      const number = Rounds.rows($.queries.rounds).reduce((max, round) => Math.max(max, round.number), 0) + 1
      const ids = players.map((p) => p.id)
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const swap = ids[i]!
        ids[i] = ids[j]!
        ids[j] = swap
      }
      const pairs: Array<{ a1: string; a2: string; b1: string; b2: string }> = []
      for (let i = 0; i + 3 < ids.length && pairs.length < MOST_COURTS; i += 4) {
        pairs.push({ a1: ids[i]!, a2: ids[i + 1]!, b1: ids[i + 2]!, b2: ids[i + 3]! })
      }
      return $.evolve({}).run(Rounds.put(String(number), { number, pairs }))
    },
    ClickedMatch: ($, { id }) => {
      const match = matchesOf(Rounds.rows($.queries.rounds), Scores.rows($.queries.scores), (one) => one).find((m) => m.id === id)
      if (match === undefined) return $.model
      return $.evolve({
        scoring: true,
        matchId: id,
        sa: match.done ? String(match.sa) : "",
        sb: match.done ? String(match.sb) : ""
      })
    },
    ClosedScore: ($) => $.evolve({ scoring: false }),
    UpdatedSa: ($, { value }) => $.evolve({ sa: value }),
    UpdatedSb: ($, { value }) => $.evolve({ sb: value }),
    SubmittedScore: ($) => {
      const match = matchesOf(Rounds.rows($.queries.rounds), Scores.rows($.queries.scores), (one) => one).find((m) => m.id === $.model.matchId)
      if (match === undefined) return $.evolve({ scoring: false })
      if ($.model.sa.trim() === "" || $.model.sb.trim() === "") return $.model
      const sa = toNumber($.model.sa)
      const sb = toNumber($.model.sb)
      if (sa === sb) return $.model
      return $.evolve({ scoring: false }).run(Scores.put(match.id, { number: match.number, court: match.court, sa, sb }))
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const { players: roster, idOf } = rosterOf(People.of(h.queries.people), PlayerNames.rows(h.queries.players))
    const matches = matchesOf(Rounds.rows(h.queries.rounds), Scores.rows(h.queries.scores), idOf)
    const nameOf = (id: string) => roster.find((p) => p.id === id)?.name ?? "Someone"
    const team = (one: string, two: string) => `${nameOf(one)} & ${nameOf(two)}`

    const currentRound = matches.reduce((max, m) => Math.max(max, m.number), 0)
    const roundMatches = matches.filter((m) => m.number === currentRound)
    const roundUnfinished = roundMatches.some((m) => !m.done)
    const canStart = roster.length >= 4 && (matches.length === 0 || !roundUnfinished)
    // Four to a match, so with 5, 6 or 7 someone has a break. The next round is drawn again.
    const playing = new Set(roundMatches.flatMap((m) => [m.a1, m.a2, m.b1, m.b2]))
    const resting = roster.filter((p) => !playing.has(p.id)).map((p) => p.id === me.id ? "you" : p.name)
    const startLabel = matches.length === 0 ? "Start round 1" : `Start round ${currentRound + 1}`

    // Standing: points for wins, then game difference, then name.
    const stats = roster.map((p) => ({ id: p.id, name: p.name, points: 0, won: 0, diff: 0 }))
    const byId = new Map(stats.map((s) => [s.id, s]))
    for (const m of matches) {
      if (!m.done) continue
      const aWon = m.sa > m.sb
      const add = (id: string, won: boolean, scored: number, against: number) => {
        const s = byId.get(id)
        if (s === undefined) return
        if (won) {
          s.points += WIN_POINTS
          s.won += 1
        }
        s.diff += scored - against
      }
      add(m.a1, aWon, m.sa, m.sb)
      add(m.a2, aWon, m.sa, m.sb)
      add(m.b1, !aWon, m.sb, m.sa)
      add(m.b2, !aWon, m.sb, m.sa)
    }
    const ranked = [...stats].sort((a, b) => b.points - a.points || b.diff - a.diff || a.name.localeCompare(b.name))
    const leader = ranked[0]
    const started = matches.some((m) => m.done)
    const maxPoints = Math.max(1, leader === undefined ? 1 : leader.points)

    const display = (id: string, name: string) => (id === me.id ? "You" : name)

    const sheetMatch = matches.find((m) => m.id === model.matchId)
    const canSave = model.sa.trim() !== "" && model.sb.trim() !== "" && toNumber(model.sa) !== toNumber(model.sb)

    return Page(h, {
      footer: canStart ? [Button(h, { onPress: Msg.ClickedNewRound() }).children(startLabel)] : undefined,
      children: [
        started && leader !== undefined && Top(h, {
          art: "trophy",
          value: display(leader.id, leader.name),
          label: "leads",
          detail: `${String(leader.points)} points, ${String(leader.won)} wins`
        }),
        matches.length === 0
          ? Section(h, {
            title: "Players",
            children: [
              roster.length === 0
                ? Empty(h, { art: "tennis", text: "Add the names of everyone playing" })
                : List(h, {
                  label: "Players",
                  children: roster.map((p) =>
                    Row(h, {
                      key: p.id,
                      title: display(p.id, p.name),
                      leading: [Avatar(h, { name: p.name })],
                      trailing: p.removable
                        ? [IconButton(h, { icon: "trash", label: `Remove ${p.name}`, variant: "destructive", onPress: Msg.ClickedRemovePlayer({ id: p.id }) })]
                        : []
                    }))
                }),
              AddBar(h, {
                label: "Add a player",
                value: model.newName,
                onInput: ({ value }) => Msg.UpdatedNewName({ value }),
                onSubmit: Msg.SubmittedNewPlayer(),
                button: "Add",
                placeholder: "Name"
              }),
              roster.length < 4 && h.p.class("text-sm text-muted-foreground").children(`Add ${4 - roster.length} more to start.`)
            ]
          })
          : Section(h, {
            title: `Round ${String(currentRound)}`,
            children: [
              List(h, {
                label: `Round ${String(currentRound)}`,
                children: roundMatches.map((m) =>
                  Row(h, {
                    key: m.id,
                    title: team(m.a1, m.a2),
                    detail: `vs ${team(m.b1, m.b2)}`,
                    done: m.done,
                    onPress: Msg.ClickedMatch({ id: m.id }),
                    trailing: m.done
                      ? [h.span.class("font-mono tabular-nums text-sm").children(`${String(m.sa)}–${String(m.sb)}`)]
                      : [Button(h, { onPress: Msg.ClickedMatch({ id: m.id }), variant: "secondary", size: "sm" }).children("Score")]
                  }))
              }),
              resting.length > 0 && h.p.class("text-sm text-muted-foreground").children(`Out this round: ${resting.join(", ")}`)
            ]
          }),
        started && Section(h, {
          title: "Ranking",
          children: [
            List(h, {
              label: "Ranking",
              children: ranked.map((s) =>
                Row(h, {
                  key: s.id,
                  title: display(s.id, s.name),
                  leading: [Avatar(h, { name: s.name })],
                  trailing: [Num(h, { value: s.points })],
                  bar: { value: s.points, max: maxPoints }
                }))
            })
          ]
        }),
        Sheet(h, {
          open: model.scoring,
          title: "Score",
          onClose: Msg.ClosedScore(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedScore(),
              children: [
                TextField(h, {
                  label: sheetMatch === undefined ? "Team 1" : team(sheetMatch.a1, sheetMatch.a2),
                  kind: "number",
                  value: model.sa,
                  onInput: ({ value }) => Msg.UpdatedSa({ value })
                }),
                TextField(h, {
                  label: sheetMatch === undefined ? "Team 2" : team(sheetMatch.b1, sheetMatch.b2),
                  kind: "number",
                  value: model.sb,
                  onInput: ({ value }) => Msg.UpdatedSb({ value })
                }),
                Button(h, { type: "submit", disabled: !canSave }).children("Save score")
              ]
            })
          ]
        })
      ]
    })
  }
})
