import { AddBar, Check, Empty, Html, IconButton, List, Me, Num, Page, People, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const Films = table("films", { title: Schema.String })
// One row per person: put on me.id, so a changed vote replaces the old one.
const Votes = table("votes", { filmId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedFilm: {},
  ToggledVote: { filmId: Schema.String },
  ClickedRemoveFilm: { filmId: Schema.String }
})

export default Html.component({
  name: "FilmVote",
  model: Schema.Struct({ draft: Schema.String }),
  message: Msg,
  queries: { films: Films.live, votes: Votes.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedFilm: ($) => {
      const title = $.model.draft.trim()
      return title === ""
        ? $.model
        : $.evolve({ draft: "" }).run(Films.add({ title }))
    },
    ToggledVote: ($, { filmId }) => {
      const me = Me.of($.queries.me)
      const mine = Votes.rows($.queries.votes).find((vote) => vote.by === me.id)
      return $.evolve({}).run(
        mine !== undefined && mine.filmId === filmId
          ? Votes.remove(mine.id)
          : Votes.put(me.id, { filmId })
      )
    },
    ClickedRemoveFilm: ($, { filmId }) => {
      const me = Me.of($.queries.me)
      const film = Films.rows($.queries.films).find((row) => row.id === filmId)
      if (film === undefined || film.by !== me.id) return $.model
      const votes = Votes.rows($.queries.votes).filter((vote) => vote.filmId === filmId)
      return votes
        .reduce((next, vote) => next.run(Votes.remove(vote.id)), $.evolve({}))
        .run(Films.remove(filmId))
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const films = Films.rows(h.queries.films)
    const votes = Votes.rows(h.queries.votes)
    const people = People.of(h.queries.people)

    const countOf = (filmId: string) => votes.filter((vote) => vote.filmId === filmId).length
    const myVote = votes.find((vote) => vote.by === me.id)
    const sorted = [...films].sort((a, b) => countOf(b.id) - countOf(a.id))
    const leader = sorted[0]
    const leaderCount = leader === undefined ? 0 : countOf(leader.id)
    const tiedWith = leader === undefined ? [] : sorted.filter((film) => film.id !== leader.id && countOf(film.id) === leaderCount)
    const voted = new Set(votes.map((vote) => vote.by)).size

    const addBar = AddBar(h, {
      label: "Suggest a film",
      value: model.draft,
      onInput: ({ value }) => Msg.UpdatedDraft({ value }),
      onSubmit: Msg.SubmittedFilm(),
      button: "Suggest",
      placeholder: "Film title"
    })

    return Page(h, {
      children: [
        leader !== undefined && Top(h, {
          art: "admission tickets",
          value: leader.title,
          label: tiedWith.length > 0
            ? "is tied for first"
            : leaderCount === 1 ? "has the only vote" : `leads with ${leaderCount} votes`,
          detail: tiedWith.length > 0
            ? `Also on ${leaderCount}: ${tiedWith.map((film) => film.title).join(", ")}`
            : myVote === undefined
              ? "You haven't voted yet"
              : myVote.filmId === leader.id
                ? "Your vote is on it"
                : "Your vote is elsewhere"
        }),
        Section(h, {
          title: "Films on Saturday",
          children: [
            films.length === 0
              ? Empty(h, { art: "popcorn", text: "Suggest the first film to watch" })
              : List(h, {
                label: "Films",
                children: sorted.map((film) => {
                  const count = countOf(film.id)
                  const mine = myVote !== undefined && myVote.filmId === film.id
                  return Row(h, {
                    key: film.id,
                    title: film.title,
                    detail: film.by === me.id ? "You suggested it" : `Suggested by ${film.byName}`,
                    selected: mine,
                    leading: [Check(h, { label: `Vote for ${film.title}`, checked: mine, onToggle: Msg.ToggledVote({ filmId: film.id }) })],
                    trailing: [
                      Num(h, { value: count }),
                      ...(film.by === me.id
                        ? [IconButton(h, { icon: "trash", label: `Remove ${film.title}`, variant: "destructive", onPress: Msg.ClickedRemoveFilm({ filmId: film.id }) })]
                        : [])
                    ]
                  })
                })
              }),
            addBar,
            films.length > 0 && people.length > 1 && Section(h, {
              title: "Who has voted",
              children: [
                List(h, {
                  label: "Who has voted",
                  children: people.map((person) => {
                    const pick = votes.find((vote) => vote.by === person.id)
                    const film = pick === undefined ? undefined : films.find((row) => row.id === pick.filmId)
                    return Row(h, {
                      key: person.id,
                      title: person.id === me.id ? "You" : person.name,
                      detail: film === undefined ? "Not voted yet" : film.title,
                      done: film !== undefined
                    })
                  })
                })
              ]
            })
          ]
        })
      ]
    })
  }
})
