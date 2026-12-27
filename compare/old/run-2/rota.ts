import { AddBar, Check, Empty, every, Html, Icon, IconButton, List, Me, Page, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const Mates = table("mates", { name: Schema.String })
const Ticks = table("ticks", { week: Schema.String, chore: Schema.String })
const Settings = table("settings", { day: Schema.String })

const CHORES = [
  { key: "kitchen", name: "Kitchen", icon: "food" },
  { key: "bathroom", name: "Bathroom", icon: "sparkle" },
  { key: "bins", name: "Bins", icon: "trash" },
  { key: "floors", name: "Floors", icon: "home" }
] as const

const Msg = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  SubmittedMate: {},
  ToggledDone: { week: Schema.String, chore: Schema.String },
  RemovedMate: { mateId: Schema.String },
  Ticked: { now: Schema.Number }
})

const DAY = 86400000
const pad2 = (n: number) => (n < 10 ? "0" : "") + String(n)
// Noon on the Monday of the week a moment falls in, so clock changes never move a week.
const mondayOf = (ms: number) => {
  const date = new Date(ms)
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return date
}
const asDay = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
const dayNumber = (date: Date) => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY)
const numberOfDay = (day: string) => {
  const parts = day.split("-").map(Number)
  return Math.round(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!) / DAY)
}
const weeksSince = (startDay: string, now: number) =>
  Math.max(0, Math.round((dayNumber(mondayOf(now)) - numberOfDay(startDay)) / 7))
const dayFromNumber = (n: number) => {
  const date = new Date(n * DAY)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}
// A week more has passed: the rota's starting Monday goes back one week, which moves every job on.
const backWeek = (day: string) => dayFromNumber(numberOfDay(day) - 7)
const firstWord = (name: string) => name.trim().toLowerCase().split(/\s+/)[0] ?? ""

export default Html.component({
  name: "CleaningRota",
  model: Schema.Struct({ name: Schema.String, now: Schema.Number }),
  message: Msg,
  queries: { mates: Mates.live, ticks: Ticks.live, settings: Settings.live, me: Me.live }
}).make({
  init: () => ({ name: "", now: Date.now() }),
  subscriptions: () => [every(1, (now: number) => Msg.Ticked({ now }))],
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedMate: ($) => {
      const name = $.model.name.trim()
      if (name === "") return $.model
      const started = Settings.rows($.queries.settings).some((row) => row.id === Settings.idOf("rota"))
      return started
        ? $.evolve({ name: "" }).run(Mates.add({ name }))
        : $.evolve({ name: "" })
            .run(Mates.add({ name }))
            .run(Settings.put("rota", { day: asDay(mondayOf(Date.now())) }))
    },
    ToggledDone: ($, { week, chore }) => {
      const ticks = Ticks.rows($.queries.ticks)
      const existing = ticks.find((tick) => tick.week === week && tick.chore === chore)
      if (existing !== undefined) return $.evolve({}).run(Ticks.remove(existing.id))
      const allDone = CHORES.every(
        (entry) => entry.key === chore || ticks.some((tick) => tick.week === week && tick.chore === entry.key)
      )
      const start = Settings.rows($.queries.settings).find((row) => row.id === Settings.idOf("rota"))
      const currentWeek = start === undefined ? undefined : String(weeksSince(start.day, $.model.now))
      // The fourth tick of this week rolls the rota on: finished ticks go, any ticked early for next week stay.
      if (allDone && start !== undefined && currentWeek === week) {
        const stale = ticks.filter((tick) => Number(tick.week) <= Number(week))
        return stale.reduce(
          (next, tick) => next.run(Ticks.remove(tick.id)),
          $.evolve({}).run(Settings.put("rota", { day: backWeek(start.day) }))
        )
      }
      return $.evolve({}).run(Ticks.put(`${week}/${chore}`, { week, chore }))
    },
    RemovedMate: ($, { mateId }) => $.evolve({}).run(Mates.remove(mateId)),
    Ticked: ($, { now }) => $.evolve({ now })
  },
  view: (h, model) => {
    const mates = Mates.rows(h.queries.mates)
    const ticks = Ticks.rows(h.queries.ticks)
    const start = Settings.rows(h.queries.settings).find((row) => row.id === Settings.idOf("rota"))
    const addBar = AddBar(h, {
      label: "Flatmate",
      value: model.name,
      placeholder: "Name",
      button: "Add",
      onInput: ({ value }) => Msg.UpdatedName({ value }),
      onSubmit: Msg.SubmittedMate()
    })

    if (mates.length === 0) {
      return Page(h, {
        children: [Empty(h, { art: "broom", text: "Add who lives here" }), addBar]
      })
    }

    const week = start === undefined ? 0 : weeksSince(start.day, model.now)
    const myMate = mates.find((mate) => firstWord(mate.name) === firstWord(Me.of(h.queries.me).name))
    const mateFor = (choreIndex: number, offset: number) => mates[(choreIndex + week + offset) % mates.length]!
    const weekKey = String(week)
    const nextKey = String(week + 1)
    const isDone = (chore: string, key: string = weekKey) => ticks.some((tick) => tick.week === key && tick.chore === chore)
    const who = (mate: { id: string; name: string }) => (mate.id === myMate?.id ? "You" : mate.name)
    const done = CHORES.filter((chore) => isDone(chore.key)).length
    const myChore = myMate === undefined ? undefined : CHORES.find((_, index) => mateFor(index, 0).id === myMate.id)

    return Page(h, {
      children: [
        myChore !== undefined && Top(h, {
          art: "broom",
          value: myChore.name,
          label: "is yours this week",
          detail: done === CHORES.length ? "All done this week" : String(CHORES.length - done) + " still to do"
        }),
        Section(h, {
          title: "This week",
          children: [
            List(h, {
              label: "This week",
              children: CHORES.map((chore, index) => {
                const finished = isDone(chore.key)
                return Row(h, {
                  key: chore.key,
                  title: chore.name,
                  detail: who(mateFor(index, 0)),
                  leading: [Icon(h, { name: chore.icon })],
                  done: finished,
                  trailing: [
                    Check(h, {
                      label: "Done " + chore.name.toLowerCase(),
                      checked: finished,
                      onToggle: Msg.ToggledDone({ week: weekKey, chore: chore.key })
                    })
                  ]
                })
              })
            })
          ]
        }),
        Section(h, {
          title: "Next week",
          children: [
            List(h, {
              label: "Next week",
              children: CHORES.map((chore, index) => {
                const finished = isDone(chore.key, nextKey)
                return Row(h, {
                  key: chore.key,
                  title: chore.name,
                  detail: who(mateFor(index, 1)),
                  leading: [Icon(h, { name: chore.icon })],
                  done: finished,
                  trailing: [
                    Check(h, {
                      label: "Done " + chore.name.toLowerCase() + " next week",
                      checked: finished,
                      onToggle: Msg.ToggledDone({ week: nextKey, chore: chore.key })
                    })
                  ]
                })
              })
            })
          ]
        }),
        Section(h, {
          title: "Flatmates",
          children: [
            List(h, {
              label: "Flatmates",
              children: mates.map((mate) =>
                Row(h, {
                  key: mate.id,
                  title: mate.name,
                  detail: mate.id === myMate?.id ? "You" : undefined,
                  trailing: [
                    IconButton(h, {
                      icon: "trash",
                      label: "Remove " + mate.name,
                      variant: "destructive",
                      onPress: Msg.RemovedMate({ mateId: mate.id })
                    })
                  ]
                }))
            }),
            addBar
          ]
        })
      ]
    })
  }
})
