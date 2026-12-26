import { Command, Component } from "@effect/ui"
import { Schema } from "effect"
import { Busy, LinkPage, Place } from "../shared/ask.ts"
import * as Bridge from "./bridge.ts"

export { Busy, LinkPage, Place }

const Ask = Command.make("Ask", { args: { what: Schema.String, input: Schema.Any } }, ({ input, what }) => Bridge.askFor(what, input))

const SORRY = "That didn't work. Try again."
/** One answer to a look-up, which always comes. */
const look = <A, D, F>(what: string, input: unknown, to: { readonly done: (found: A) => D; readonly failed: (why: string) => F }) =>
  Command.map(Ask.make({ what, input }), (answer: Bridge.Answer): D | F => answer.ok ? to.done(answer.value as A) : to.failed(answer.why === "" ? SORRY : answer.why))
/** Something people agree to on Pecu's own panel, which also says how it went. The app hears of it only when it was done. */
const agree = <M>(what: string, input: unknown, done: M | undefined) =>
  Command.map(Ask.make({ what, input }), (answer: Bridge.Answer) => answer.ok && done !== undefined ? done : Component.noop as unknown as M)

const tidy = (value: string | undefined, most: number) => (value ?? "").trim().slice(0, most)

/** Reads a page someone pasted the address of. `find` says what to look for on it, and comes back as `page.list`. */
export const readLink = <D, F>(options: { readonly url: string; readonly find: string }, to: { readonly done: (page: LinkPage) => D; readonly failed: (why: string) => F }) =>
  look<LinkPage, D, F>("link", { url: options.url.trim().slice(0, 2100), find: tidy(options.find, 200) }, to)

/** Looks for places on Google Maps. `near` is a town or a part of one. */
export const findPlaces = <D, F>(options: { readonly text: string; readonly near?: string | undefined }, to: { readonly done: (places: ReadonlyArray<Place>) => D; readonly failed: (why: string) => F }) =>
  look<ReadonlyArray<Place>, D, F>("places", { text: tidy(options.text, 120), near: tidy(options.near, 80) }, to)

/** A panel with the way there and the place on Google Maps. */
export const openPlace = (place: Place) => agree<never>("place", { id: place.id, name: tidy(place.name, 120), address: tidy(place.address, 200) }, undefined)

/** Puts something in the calendar of whoever pressed. No `time` is a whole day. */
export const addToCalendar = <M = never>(event: {
  readonly title: string
  readonly day: string
  readonly time?: string | undefined
  readonly minutes?: number | undefined
  readonly place?: string | undefined
  readonly notes?: string | undefined
}, done?: M) =>
  agree("calendar", {
    title: tidy(event.title, 120), day: event.day, time: event.time ?? "", minutes: Math.max(5, Math.round(event.minutes ?? 60)), place: tidy(event.place, 200), notes: tidy(event.notes, 500)
  }, done)

/** When whoever pressed has something on, from one day to another, both included. Never what it is. `closed` when they'd rather not say. */
export const whenBusy = <D, C>(days: { readonly from: string; readonly to: string }, to: { readonly done: (busy: ReadonlyArray<Busy>) => D; readonly closed: C }) =>
  Command.map(Ask.make({ what: "busy", input: { from: days.from, to: days.to } }), (answer: Bridge.Answer): D | C => answer.ok ? to.done(answer.value as ReadonlyArray<Busy>) : to.closed)

/** Puts a bill in a Splitwise group of whoever pressed. `paidBy` and each `person` are people's ids here. */
export const sendToSplitwise = <M = never>(bill: {
  readonly title: string
  readonly currency?: string | undefined
  readonly paidBy: string
  readonly shares: ReadonlyArray<{ readonly person: string; readonly name: string; readonly amount: number }>
}, done?: M) =>
  agree("splitwise", {
    title: tidy(bill.title, 120), currency: (bill.currency ?? "EUR").toUpperCase(), paidBy: bill.paidBy,
    shares: bill.shares.map((share) => ({ person: share.person, name: tidy(share.name, 60), cents: Math.round((Number.isFinite(share.amount) ? share.amount : 0) * 100) }))
  }, done)

/** Saves photos from the app as an album in the Google Drive of whoever pressed. */
export const savePhotos = <M = never>(album: { readonly title: string; readonly photos: ReadonlyArray<string> }, done?: M) =>
  agree("album", { title: tidy(album.title, 120), photos: album.photos }, done)

/** Reminds whoever pressed, on WhatsApp or by email. */
export const remindMe = <M = never>(reminder: { readonly text: string; readonly day: string; readonly time: string }, done?: M) =>
  agree("remind", { text: tidy(reminder.text, 140), day: reminder.day, time: reminder.time }, done)
