import { AddBar, Empty, Html, IconButton, List, Me, Num, Page, People, Row, Schema, Section, Top, table, UiSchema } from "pecu"

const Films = table("films", { title: Schema.String })
// One row per person, keyed by their id, so everyone has exactly one vote and can move it.
const Votes = table("votes", { filmId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  UpdatedTitle: { value: Schema.String },
  SubmittedFilm: {},
  ClickedVote: { filmId: Schema.String },
  ClickedRemove: { filmId: Schema.String }
})

export default Html.component({
  name: "FilmNight",
  model: Schema.Struct({ title: Schema.String }),
  message: Msg,
  queries: { films: Films.live, votes: Votes.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ title: "" }),
  update: {
    UpdatedTitle: ($, { value }) => $.evolve({ title: value }),
    SubmittedFilm: ($) => {
      const title = $.model.title.trim()
      return title === "" ? $.model : $.evolve({ title: "" }).run(Films.add({ title }))
    },
    ClickedVote: ($, { filmId }) => {
      const me = Me.of($.queries.me)
      const mine = Votes.rows($.queries.votes).find((vote) => vote.by === me.id)
      return mine !== undefined && mine.filmId === filmId
        ? $.evolve({}).run(Votes.remove(mine.id))
        : $.evolve({}).run(Votes.put(me.id, { filmId }))
    },
    ClickedRemove: ($, { filmId }) => {
      const votes = Votes.rows($.queries.votes).filter((vote) => vote.filmId === filmId)
      return votes
        .reduce((next, vote) => next.run(Votes.remove(vote.id)), $.evolve({}).run(Films.remove(filmId)))
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const people = People.of(h.queries.people)
    const votes = Votes.rows(h.queries.votes)
    // Votes for a film that has since been removed are not counted.
    const count = (filmId: string) => votes.filter((vote) => vote.filmId === filmId).length
    const films = [...Films.rows(h.queries.films)].sort((a, b) => count(b.id) - count(a.id))
    const nameOf = (personId: string) => personId === me.id ? "You" : (people.find((person) => person.id === personId)?.name ?? "Someone")
    const votersOf = (filmId: string) => votes.filter((vote) => vote.filmId === filmId).map((vote) => nameOf(vote.by))
    const myVote = votes.find((vote) => vote.by === me.id)
    const myFilm = myVote === undefined ? undefined : films.find((film) => film.id === myVote.filmId)
    const leader = films[0]
    const leaderCount = leader === undefined ? 0 : count(leader.id)

    return Page(h, {
      children: [
        films.length > 0 && leader !== undefined && leaderCount > 0 && Top(h, {
          art: "popcorn",
          value: leader.title,
          label: `${leaderCount} ${leaderCount === 1 ? "vote" : "votes"} so far`,
          detail: myFilm === undefined
            ? "You haven't voted yet"
            : myFilm.id === leader.id
              ? "Your vote is here"
              : `You voted for ${myFilm.title}`
        }),
        Section(h, {
          title: "What we could watch",
          children: [
            films.length === 0
              ? Empty(h, { art: "popcorn", text: "Suggest the first film to watch" })
              : List(h, {
                label: "Films",
                children: films.map((film) => {
                  const voters = votersOf(film.id)
                  return Row(h, {
                    key: film.id,
                    title: film.title,
                    detail: voters.length === 0 ? "No votes yet" : voters.join(", "),
                    selected: myVote !== undefined && myVote.filmId === film.id,
                    onPress: Msg.ClickedVote({ filmId: film.id }),
                    trailing: [
                      Num(h, { value: count(film.id) }),
                      IconButton(h, { icon: "trash", label: `Remove ${film.title}`, variant: "destructive", onPress: Msg.ClickedRemove({ filmId: film.id }) })
                    ]
                  })
                })
              }),
            AddBar(h, {
              label: "Suggest a film",
              value: model.title,
              placeholder: "Film title",
              onInput: ({ value }) => Msg.UpdatedTitle({ value }),
              onSubmit: Msg.SubmittedFilm(),
              button: "Suggest"
            })
          ]
        })
      ]
    })
  }
})
