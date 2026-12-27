import { Button, Empty, Form, Html, Icon, IconButton, List, Me, Num, Page, Row, Schema, Section, Sheet, table, TextField, Top, UiSchema } from "pecu"

const Songs = table("songs", { title: Schema.String, artist: Schema.String })
const Votes = table("votes", { songId: Schema.String, personId: Schema.String })
const Played = table("played", { songId: Schema.String })

const Msg = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClosedAdd: {},
  UpdatedTitle: { value: Schema.String },
  UpdatedArtist: { value: Schema.String },
  SubmittedSong: {},
  ToggledVote: { songId: Schema.String },
  ToggledPlayed: { songId: Schema.String }
})

export default Html.component({
  name: "PartyPlaylist",
  model: Schema.Struct({ adding: Schema.Boolean, title: Schema.String, artist: Schema.String }),
  message: Msg,
  queries: { songs: Songs.live, votes: Votes.live, played: Played.live, me: Me.live }
}).make({
  init: () => ({ adding: false, title: "", artist: "" }),
  update: {
    ClickedAdd: ($) => $.evolve({ adding: true }),
    ClosedAdd: ($) => $.evolve({ adding: false }),
    UpdatedTitle: ($, { value }) => $.evolve({ title: value }),
    UpdatedArtist: ($, { value }) => $.evolve({ artist: value }),
    SubmittedSong: ($) => {
      const title = $.model.title.trim()
      if (title === "") return $.model
      return $.evolve({ adding: false, title: "", artist: "" }).run(Songs.add({ title, artist: $.model.artist.trim() }))
    },
    ToggledVote: ($, { songId }) => {
      const me = Me.of($.queries.me)
      const mine = Votes.rows($.queries.votes).find((vote) => vote.songId === songId && vote.personId === me.id)
      return $.evolve({}).run(
        mine === undefined
          ? Votes.put(`${songId}/${me.id}`, { songId, personId: me.id })
          : Votes.remove(mine.id)
      )
    },
    ToggledPlayed: ($, { songId }) => {
      if (!Me.of($.queries.me).host) return $.model
      const played = Played.rows($.queries.played).find((row) => row.songId === songId)
      return $.evolve({}).run(
        played === undefined ? Played.put(songId, { songId }) : Played.remove(played.id)
      )
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const songs = Songs.rows(h.queries.songs)
    const votes = Votes.rows(h.queries.votes)
    const played = Played.rows(h.queries.played)

    const votesOf = (songId: string) => votes.filter((vote) => vote.songId === songId).length
    const mine = (songId: string) => votes.some((vote) => vote.songId === songId && vote.personId === me.id)
    const playedRow = (songId: string) => played.find((row) => row.songId === songId)

    const queue = [...songs]
      .filter((song) => playedRow(song.id) === undefined)
      .sort((a, b) => votesOf(b.id) - votesOf(a.id) || a.at - b.at)
    const done = [...songs]
      .filter((song) => playedRow(song.id) !== undefined)
      .sort((a, b) => playedRow(a.id)!.at - playedRow(b.id)!.at)

    const voteText = (count: number) => (count === 0 ? "no votes yet" : count === 1 ? "1 vote" : `${String(count)} votes`)
    const top = queue[0]
    const add = Button(h, { onPress: Msg.ClickedAdd() }).children("Add a song")

    return Page(h, {
      footer: songs.length === 0 ? undefined : [add],
      children: [
        songs.length === 0
          ? Empty(h, { art: "musical notes", text: "Add the first song for tonight", action: [add] })
          : top !== undefined
            ? Top(h, {
              art: "musical notes",
              label: "Next up",
              value: top.title,
              detail: top.artist === "" ? voteText(votesOf(top.id)) : `${top.artist}, ${voteText(votesOf(top.id))}`
            })
            : Top(h, {
              art: "party popper",
              label: "Next up",
              value: "All played",
              detail: "Add a song to keep going"
            }),
        queue.length > 0 && Section(h, {
          title: "Queue",
          children: [
            List(h, {
              label: "Songs to play",
              children: queue.map((song) => {
                const count = Num(h, { value: votesOf(song.id) })
                const mark = IconButton(h, {
                  icon: "check",
                  label: `Mark ${song.title} played`,
                  onPress: Msg.ToggledPlayed({ songId: song.id })
                })
                return Row(h, {
                  key: song.id,
                  title: song.title,
                  detail: song.artist === "" ? undefined : song.artist,
                  leading: mine(song.id) ? [Icon(h, { name: "heart" })] : [],
                  trailing: me.host ? [count, mark] : [count],
                  selected: mine(song.id),
                  onPress: Msg.ToggledVote({ songId: song.id })
                })
              })
            })
          ]
        }),
        done.length > 0 && Section(h, {
          title: "Played",
          children: [
            List(h, {
              label: "Songs played",
              children: done.map((song) =>
                Row(h, {
                  key: song.id,
                  title: song.title,
                  detail: song.artist === "" ? undefined : song.artist,
                  done: true,
                  trailing: me.host
                    ? [IconButton(h, {
                      icon: "minus",
                      label: `Mark ${song.title} not played`,
                      onPress: Msg.ToggledPlayed({ songId: song.id })
                    })]
                    : []
                }))
            })
          ]
        }),
        Sheet(h, {
          open: model.adding,
          title: "Add a song",
          onClose: Msg.ClosedAdd(),
          children: [
            Form(h, {
              onSubmit: Msg.SubmittedSong(),
              children: [
                TextField(h, {
                  label: "Song",
                  value: model.title,
                  placeholder: "Title",
                  onInput: ({ value }) => Msg.UpdatedTitle({ value })
                }),
                TextField(h, {
                  label: "Artist",
                  value: model.artist,
                  placeholder: "Optional",
                  onInput: ({ value }) => Msg.UpdatedArtist({ value })
                }),
                Button(h, { type: "submit", disabled: model.title.trim() === "" }).children("Add")
              ]
            })
          ]
        })
      ]
    })
  }
})
