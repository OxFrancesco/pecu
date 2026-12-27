import { AddBar, Button, Empty, findPlaces, Html, IconButton, List, Me, Num, Page, Place, Row, Schema, Section, Sheet, table, TextField, Top, UiSchema } from "pecu"

const Places = table("places", { name: Schema.String, address: Schema.String, placeId: Schema.String })
// One row per person, so nobody can vote twice.
const Votes = table("votes", { placeKey: Schema.String })

const placeKey = (name: string) => name.trim().toLowerCase()
const MAX_VOTES = 3
const voteKey = (personId: string, key: string) => `${personId}/${key}`

const Msg = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedPlace: {},
  VotedPlace: { placeKey: Schema.String },
  RemovedPlace: { placeKey: Schema.String, placeId: Schema.String },
  ClickedFind: {},
  ClosedFind: {},
  UpdatedQuery: { value: Schema.String },
  SubmittedQuery: {},
  FoundPlaces: { places: Schema.Array(Place) },
  FailedPlaces: { why: Schema.String },
  PickedPlace: { place: Place }
})

export default Html.component({
  name: "FridayDinnerVote",
  model: Schema.Struct({
    draft: Schema.String,
    finding: Schema.Boolean,
    query: Schema.String,
    searching: Schema.Boolean,
    results: Schema.Array(Place),
    error: Schema.String,
    notice: Schema.String
  }),
  message: Msg,
  queries: { places: Places.live, votes: Votes.live, me: Me.live }
}).make({
  init: () => ({ draft: "", finding: false, query: "", searching: false, results: [], error: "", notice: "" }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedPlace: ($) => {
      const name = $.model.draft.trim()
      if (name === "") return $.model
      const me = Me.of($.queries.me)
      const key = placeKey(name)
      const existing = Places.rows($.queries.places).find((row) => placeKey(row.name) === key)
      const mine = Votes.rows($.queries.votes).filter((vote) => vote.by === me.id)
      const already = mine.some((vote) => vote.placeKey === key)
      const withPlace = existing !== undefined
        ? $.evolve({ draft: "" })
        : $.evolve({ draft: "" }).run(Places.put(key, { name, address: "", placeId: "" }))
      return already || mine.length >= MAX_VOTES
        ? withPlace
        : withPlace.run(Votes.put(voteKey(me.id, key), { placeKey: key }))
    },
    VotedPlace: ($, { placeKey: key }) => {
      const me = Me.of($.queries.me)
      const mine = Votes.rows($.queries.votes).filter((vote) => vote.by === me.id)
      const existing = mine.find((vote) => vote.placeKey === key)
      if (existing !== undefined) return $.evolve({ notice: "" }).run(Votes.remove(existing.id))
      return mine.length >= MAX_VOTES
        ? $.evolve({ notice: "You already have 3 votes. Untick one first." })
        : $.evolve({ notice: "" }).run(Votes.put(voteKey(me.id, key), { placeKey: key }))
    },
    RemovedPlace: ($, { placeKey: key, placeId }) =>
      Votes.rows($.queries.votes)
        .filter((vote) => vote.placeKey === key)
        .reduce((next, vote) => next.run(Votes.remove(vote.id)), $.evolve({}).run(Places.remove(placeId))),
    ClickedFind: ($) => $.evolve({ finding: true, query: "", results: [], error: "", searching: false }),
    ClosedFind: ($) => $.evolve({ finding: false }),
    UpdatedQuery: ($, { value }) => $.evolve({ query: value }),
    SubmittedQuery: ($) => {
      const text = $.model.query.trim()
      if (text === "") return $.model
      return $.evolve({ searching: true, error: "" }).run(
        findPlaces({ text }, {
          done: (places) => Msg.FoundPlaces({ places }),
          failed: (why) => Msg.FailedPlaces({ why })
        })
      )
    },
    FoundPlaces: ($, { places }) => $.evolve({ searching: false, results: places }),
    FailedPlaces: ($, { why }) => $.evolve({ searching: false, error: why }),
    PickedPlace: ($, { place }) => {
      const me = Me.of($.queries.me)
      const key = placeKey(place.name)
      const mine = Votes.rows($.queries.votes).filter((vote) => vote.by === me.id)
      const already = mine.some((vote) => vote.placeKey === key)
      const picked = $.evolve({ finding: false, query: "", results: [], error: "" })
        .run(Places.put(key, { name: place.name, address: place.address ?? "", placeId: place.id }))
      return already || mine.length >= MAX_VOTES
        ? picked
        : picked.run(Votes.put(voteKey(me.id, key), { placeKey: key }))
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const votes = Votes.rows(h.queries.votes)
    const countOf = (key: string) => votes.filter((vote) => vote.placeKey === key).length
    const myVotes = votes.filter((vote) => vote.by === me.id)
    const places = [...Places.rows(h.queries.places)]
      .map((row) => ({ row, key: placeKey(row.name), count: countOf(placeKey(row.name)) }))
      .sort((a, b) => b.count - a.count || a.row.at - b.row.at)
    const max = Math.max(1, ...places.map((place) => place.count))
    const leader = places.length > 0 && places[0]!.count > 0 ? places[0]! : undefined

    const find = Button(h, { onPress: Msg.ClickedFind(), variant: "secondary" }).children("Find places")

    return Page(h, {
      footer: places.length === 0 ? undefined : [find],
      children: [
        leader !== undefined && Top(h, {
          art: "fork and knife with plate",
          value: leader.row.name,
          label: leader.count === 1 ? "has 1 vote" : `leads with ${leader.count} votes`
        }),
        Section(h, {
          title: places.length === 0 ? undefined : "Suggestions",
          children: [
            places.length === 0
              ? Empty(h, { art: "fork and knife with plate", text: "Suggest a place for Friday", action: [find] })
              : List(h, {
                label: "Suggestions",
                children: places.map(({ row, key, count }) =>
                  Row(h, {
                    key: row.id,
                    title: row.name,
                    detail: row.address !== "" ? row.address : undefined,
                    selected: myVotes.some((vote) => vote.placeKey === key),
                    bar: { value: count, max },
                    onPress: Msg.VotedPlace({ placeKey: key }),
                    trailing: row.by === me.id
                      ? [
                          Num(h, { value: String(count) }),
                          IconButton(h, { icon: "trash", label: `Remove ${row.name}`, variant: "destructive", onPress: Msg.RemovedPlace({ placeKey: key, placeId: row.id }) })
                        ]
                      : [Num(h, { value: String(count) })]
                  }))
              }),
            model.notice !== "" && h.p.class("text-sm text-destructive-text").children(model.notice),
            AddBar(h, {
              label: "Suggest a place",
              placeholder: "Place name",
              button: "Add",
              value: model.draft,
              onInput: ({ value }) => Msg.UpdatedDraft({ value }),
              onSubmit: Msg.SubmittedPlace()
            })
          ]
        }),
        Sheet(h, {
          open: model.finding,
          title: "Find a place",
          onClose: Msg.ClosedFind(),
          children: [
            TextField(h, {
              label: "Search for a place",
              placeholder: "Pizza or a name",
              value: model.query,
              error: model.error === "" ? undefined : model.error,
              onInput: ({ value }) => Msg.UpdatedQuery({ value })
            }),
            Button(h, { onPress: Msg.SubmittedQuery(), disabled: model.searching || model.query.trim() === "" })
              .children(model.searching ? "Searching" : "Search"),
            model.results.length > 0 && List(h, {
              label: "Places found",
              children: model.results.map((place) =>
                Row(h, {
                  key: place.id,
                  title: place.name,
                  detail: place.address,
                  onPress: Msg.PickedPlace({ place })
                }))
            })
          ]
        })
      ]
    })
  }
})
