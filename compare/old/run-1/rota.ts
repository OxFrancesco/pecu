import { AddBar, Avatar, Button, Check, Html, IconButton, List, Me, Page, People, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const JOBS: ReadonlyArray<string> = ["Kitchen", "Bathroom", "Bins", "Floors"]
const COUNTED: ReadonlyArray<string> = ["None", "One", "Two", "Three", "Four"]

// The week everyone is on, one row, replaced as it moves on.
const Rota = table("rota", { week: Schema.Number })
// One row for each job that is ticked off this week.
const Ticks = table("ticks", { week: Schema.Number, job: Schema.String })
// Flatmates typed in by hand, after the ones who joined.
const Extras = table("extras", { name: Schema.String })

const Msg = UiSchema.TaggedEnum({
  ToggledJob: { job: Schema.String },
  UpdatedName: { value: Schema.String },
  SubmittedMember: {},
  ClickedRemoveMember: { id: Schema.String },
  ClickedNextWeek: {}
})

type Member = { id: string; name: string }

const membersOf = (
  people: ReadonlyArray<{ id: string; name: string }>,
  extras: ReadonlyArray<{ id: string; name: string }>
): ReadonlyArray<Member> => [
  ...people.map((person) => ({ id: person.id, name: person.name })),
  ...extras.map((extra) => ({ id: extra.id, name: extra.name }))
]

const weekOf = (rows: ReadonlyArray<{ week: number }>): number => (rows.length === 0 ? 0 : rows[0]!.week)

// Every week each job moves on to the next flatmate in the list.
const assign = (members: ReadonlyArray<Member>, week: number, index: number): Member | undefined => {
  if (members.length === 0) return undefined
  const at = (((index + week) % members.length) + members.length) % members.length
  return members[at]
}

export default Html.component({
  name: "CleaningRota",
  model: Schema.Struct({ name: Schema.String, error: Schema.String }),
  message: Msg,
  queries: { rota: Rota.live, ticks: Ticks.live, extras: Extras.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ name: "", error: "" }),
  update: {
    ToggledJob: ($, { job }) => {
      const me = Me.of($.queries.me)
      const members = membersOf(People.of($.queries.people), Extras.rows($.queries.extras))
      const week = weekOf(Rota.rows($.queries.rota))
      const index = JOBS.indexOf(job)
      if (index < 0) return $.model
      const who = assign(members, week, index)
      if (who === undefined || who.id !== me.id) return $.model
      const existing = Ticks.rows($.queries.ticks).find((tick) => tick.week === week && tick.job === job)
      return $.evolve({}).run(existing === undefined ? Ticks.put(`${week}/${job}`, { week, job }) : Ticks.remove(existing.id))
    },
    UpdatedName: ($, { value }) => $.evolve({ name: value, error: "" }),
    SubmittedMember: ($) => {
      const name = $.model.name.trim()
      if (name === "") return $.model
      const members = membersOf(People.of($.queries.people), Extras.rows($.queries.extras))
      if (members.some((member) => member.name.toLowerCase() === name.toLowerCase()))
        return $.evolve({ name: "", error: `${name} is already in the rota` })
      // The jobs are dealt again, so this week's ticks no longer match who did them.
      const week = weekOf(Rota.rows($.queries.rota))
      return Ticks.rows($.queries.ticks)
        .filter((tick) => tick.week === week)
        .reduce((next, tick) => next.run(Ticks.remove(tick.id)), $.evolve({ name: "", error: "" }).run(Extras.add({ name })))
    },
    ClickedRemoveMember: ($, { id }) => {
      const week = weekOf(Rota.rows($.queries.rota))
      return Ticks.rows($.queries.ticks)
        .filter((tick) => tick.week === week)
        .reduce((next, tick) => next.run(Ticks.remove(tick.id)), $.evolve({ error: "" }).run(Extras.remove(id)))
    },
    ClickedNextWeek: ($) => $.evolve({ error: "" }).run(Rota.put("current", { week: weekOf(Rota.rows($.queries.rota)) + 1 }))
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const extras = Extras.rows(h.queries.extras)
    const members = membersOf(People.of(h.queries.people), extras)
    const week = weekOf(Rota.rows(h.queries.rota))
    const ticks = Ticks.rows(h.queries.ticks).filter((tick) => tick.week === week)
    const thisWeek = JOBS.map((job, index) => ({ job, who: assign(members, week, index) }))
    const nextWeek = JOBS.map((job, index) => ({ job, who: assign(members, week + 1, index) }))
    const mine = thisWeek.filter((row) => row.who !== undefined && row.who.id === me.id)
    const doneCount = thisWeek.filter((row) => ticks.some((tick) => tick.job === row.job)).length
    const topValue = mine.length === 0 ? "Free" : mine.length <= 2 ? mine.map((row) => row.job).join(" and ") : `${mine.length} jobs`
    const topLabel = mine.length === 0 ? "This week" : "You're on"

    return Page(h, {
      footer: [Button(h, { onPress: Msg.ClickedNextWeek(), variant: "secondary" }).children("Start next week")],
      children: [
        Top(h, {
          art: "broom",
          value: topValue,
          label: topLabel,
          detail: doneCount === JOBS.length ? "Everything is done" : `${COUNTED[doneCount] ?? "None"} of four done`
        }),
        Section(h, {
          title: "This week",
          children: [
            List(h, {
              label: "Jobs this week",
              children: thisWeek.map(({ job, who }) => {
                const ticked = ticks.some((tick) => tick.job === job)
                const isMine = who !== undefined && who.id === me.id
                return Row(h, {
                  key: job,
                  title: job,
                  detail: who === undefined ? "Nobody" : isMine ? "You" : who.name,
                  leading: [Avatar(h, { name: who === undefined ? job : who.name })],
                  trailing: isMine
                    ? [Check(h, { label: `I did the ${job.toLowerCase()}`, checked: ticked, onToggle: Msg.ToggledJob({ job }) })]
                    : [],
                  done: ticked
                })
              })
            })
          ]
        }),
        Section(h, {
          title: "Next week",
          children: [
            List(h, {
              label: "Jobs next week",
              children: nextWeek.map(({ job, who }) =>
                Row(h, {
                  key: job,
                  title: job,
                  detail: who === undefined ? "Nobody" : who.id === me.id ? "You" : who.name,
                  leading: [Avatar(h, { name: who === undefined ? job : who.name })]
                }))
            })
          ]
        }),
        Section(h, {
          title: "Flatmates",
          children: [
            List(h, {
              label: "Flatmates",
              children: members.map((member) =>
                Row(h, {
                  key: member.id,
                  title: member.id === me.id ? "You" : member.name,
                  leading: [Avatar(h, { name: member.name })],
                  trailing: extras.some((extra) => extra.id === member.id)
                    ? [IconButton(h, { icon: "trash", label: `Remove ${member.name}`, variant: "destructive", onPress: Msg.ClickedRemoveMember({ id: member.id }) })]
                    : []
                }))
            }),
            AddBar(h, {
              label: "Add a flatmate",
              value: model.name,
              placeholder: "Name",
              button: "Add",
              onInput: ({ value }) => Msg.UpdatedName({ value }),
              onSubmit: Msg.SubmittedMember()
            }),
            model.error !== "" ? h.p.class("text-sm text-destructive-text").children(model.error) : null
          ]
        })
      ]
    })
  }
})
