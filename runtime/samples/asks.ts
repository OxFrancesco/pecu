// Everything an app can ask Pecu for, on one page: bun scripts/try.ts runtime/samples/asks.ts, and planted by e2e/connections.ts
import { addToCalendar, Button, Busy, findPlaces, Html, Icon, LinkPage, List, Me, openPlace, Page, PhotoButton, PhotoGrid, Place, readLink, remindMe, Row, savePhotos, Schema, Section, sendToSplitwise, table, TextField, Top, UiSchema, whenBusy } from "pecu"

const Photos = table("photos", { photo: Schema.String })
const Shopping = table("shopping", { name: Schema.String })
const Busies = table("busyTimes", { personId: Schema.String, blocks: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  UpdatedLink: { value: Schema.String },
  ClickedRead: {},
  ReadPage: { page: LinkPage },
  FailedLook: { why: Schema.String },
  ClickedFind: {},
  FoundPlaces: { places: Schema.Array(Place) },
  ClickedPlace: { place: Place },
  AddedPhotos: { photos: Schema.Array(Schema.String) },
  ClickedCalendar: {},
  AddedToCalendar: {},
  ClickedBusy: {},
  FoundBusy: { busy: Schema.Array(Busy) },
  ClosedBusy: {},
  ClickedRemind: {},
  ClickedRemindLater: {},
  ClickedSplitwise: {},
  ClickedAlbum: {}
})

const day = (from: number) => {
  const at = new Date(Date.now() + from * 86_400_000)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`
}
const soon = () => {
  const at = new Date(Date.now() + 3 * 3_600_000)
  return { day: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`, time: `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` }
}

export default Html.component({
  name: "Asks",
  model: Schema.Struct({ link: Schema.String, reading: Schema.Boolean, why: Schema.String, places: Schema.Array(Place), added: Schema.Boolean, asking: Schema.Boolean }),
  message: Msg,
  queries: { photos: Photos.live, shopping: Shopping.live, me: Me.live }
}).make({
  init: () => ({ link: "", reading: false, why: "", places: [], added: false, asking: false }),
  update: {
    UpdatedLink: ($, { value }) => $.evolve({ link: value }),
    ClickedRead: ($) =>
      $.evolve({ reading: true, why: "" }).run(readLink({ url: $.model.link, find: "the ingredients with their amounts" }, { done: (page) => Msg.ReadPage({ page }), failed: (why) => Msg.FailedLook({ why }) })),
    ReadPage: ($, { page }) => page.list.slice(0, 20).reduce((next, name) => next.run(Shopping.add({ name })), $.evolve({ reading: false, link: "" })),
    FailedLook: ($, { why }) => $.evolve({ reading: false, why }),
    ClickedFind: ($) => $.evolve({ reading: true, why: "" }).run(findPlaces({ text: "trattoria", near: "Trastevere" }, { done: (places) => Msg.FoundPlaces({ places }), failed: (why) => Msg.FailedLook({ why }) })),
    FoundPlaces: ($, { places }) => $.evolve({ reading: false, places: () => places }),
    ClickedPlace: ($, { place }) => $.evolve({}).run(openPlace(place)),
    AddedPhotos: ($, { photos }) => photos.reduce((next, photo) => next.run(Photos.add({ photo })), $.evolve({ why: "" })),
    ClickedCalendar: ($) => $.evolve({}).run(addToCalendar({ title: "Padel with everyone", day: day(3), time: "19:30", minutes: 90, place: "Padel Club Roma", notes: "Bring balls" }, Msg.AddedToCalendar())),
    AddedToCalendar: ($) => $.evolve({ added: true }),
    ClickedBusy: ($) => $.evolve({ asking: true }).run(whenBusy({ from: day(0), to: day(6) }, { done: (busy) => Msg.FoundBusy({ busy }), closed: Msg.ClosedBusy() })),
    ClosedBusy: ($) => $.evolve({ asking: false }),
    FoundBusy: ($, { busy }) => $.evolve({ asking: false }).run(Busies.put(Me.of($.queries.me).id, { personId: Me.of($.queries.me).id, blocks: busy.length })),
    ClickedRemind: ($) => $.evolve({}).run(remindMe({ text: "Padel tonight, bring balls", ...soon() })),
    ClickedRemindLater: ($) => $.evolve({}).run(remindMe({ text: "Pay Ada back for dinner", day: day(5), time: "18:00" })),
    ClickedSplitwise: ($) => {
      const me = Me.of($.queries.me)
      return $.evolve({}).run(sendToSplitwise({ title: "Dinner at Enzo", paidBy: me.id, shares: [{ person: me.id, name: me.name, amount: 21.5 }, { person: "grace", name: "Grace", amount: 18.25 }] }))
    },
    ClickedAlbum: ($) => $.evolve({}).run(savePhotos({ title: "Padel night", photos: Photos.rows($.queries.photos).map((row) => row.photo) }))
  },
  view: (h, model) => {
    const photos = Photos.rows(h.queries.photos)
    const shopping = Shopping.rows(h.queries.shopping)
    const act = (label: string, icon: "calendar" | "bell" | "money" | "clock" | "save" | "pin" | "link", message: typeof Msg.Type) => Button(h, { variant: "secondary", onPress: message }).children(Icon(h, { name: icon, className: "size-4.5" }), label)
    return Page(h, {
      children: [
        Top(h, { art: "tennis", value: "Fri 19:30", label: model.added ? "is in your calendar" : "is the next match" }),
        h.div.class("grid grid-cols-2 gap-2").children(
          act("Add to calendar", "calendar", Msg.ClickedCalendar()), act(model.asking ? "Asking you" : "Share busy times", "clock", Msg.ClickedBusy()), act("Remind me", "bell", Msg.ClickedRemind()),
          act("Remind me later", "bell", Msg.ClickedRemindLater()), act("Send to Splitwise", "money", Msg.ClickedSplitwise()), act("Find a place", "pin", Msg.ClickedFind())
        ),
        model.why !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.why),
        model.places.length > 0 && List(h, { label: "Places", children: model.places.map((place) => Row(h, { key: place.id, title: place.name, detail: place.address, onPress: Msg.ClickedPlace({ place }) })) }),
        Section(h, {
          title: "Shopping list",
          children: [
            TextField(h, { label: "Link to a recipe", value: model.link, onInput: ({ value }) => Msg.UpdatedLink({ value }) }),
            Button(h, { variant: "secondary", disabled: model.reading || model.link.trim() === "", onPress: Msg.ClickedRead() }).children(model.reading ? "Reading the page" : "Get the ingredients"),
            shopping.length > 0 && List(h, { label: "Shopping list", children: shopping.map((row) => Row(h, { key: row.id, title: row.name })) })
          ]
        }),
        Section(h, {
          title: "Photos",
          children: [
            PhotoButton(h, { label: "Add photos", onPhotos: ({ photos }) => Msg.AddedPhotos({ photos }), onFail: ({ why }) => Msg.FailedLook({ why }) }),
            photos.length > 0 && PhotoGrid(h, { label: "Photos", photos: photos.map((row) => ({ key: row.id, photo: row.photo, label: `Photo by ${row.byName}` })) }),
            photos.length > 0 && act("Save the album", "save", Msg.ClickedAlbum())
          ]
        })
      ]
    })
  }
})
