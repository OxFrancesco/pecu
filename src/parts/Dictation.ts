import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Effect, Queue, Schema, Stream } from "effect"
import { api } from "../../convex/_generated/api"
import { Icon } from "../../runtime/icons.ts"
import { Button } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { LONGEST_REQUEST, LONGEST_TALK } from "../../shared/dictation.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { Mic } from "../parts.ts"
import { canRecord, record, type Recording } from "../sound.ts"
import { landWords, paperStrip } from "../strip.ts"

const SAY = COPY.dictation

const Run = { run: Schema.String }
const DictationMessage = UiSchema.TaggedEnum({
  ClickedStart: {},
  ClickedDone: {},
  ClickedCancel: {},
  StartedRecording: Run,
  Ticked: { ...Run, seconds: Schema.Number },
  StartedWriting: Run,
  HeardWords: { ...Run, words: Schema.String },
  /** Without a reason when another one took the microphone. */
  Failed: { ...Run, reason: Schema.String },
  LandedWords: Run
})
type Message = typeof DictationMessage.Type

/** The one dictation there can be on a page. Its loudness is read for every picture, so that is no part of the model. */
let current: { readonly run: string; recording: Recording | null; readonly end: () => void; readonly drop: () => void } | null = null
const level = () => current?.recording?.level() ?? 0

/** One dictation, from asking for the microphone to its words. Stopping it drops the recording. */
class Dictate extends Command.Service<Dictate>()("dictation/Dictate", { args: Run, stream: true, mode: "switch", success: DictationMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ run }) => Stream.callback<Message>((queue) => Effect.gen(function*() {
      const say = (message: Message) => Queue.offerUnsafe(queue, message)
      const fail = (reason: string) => say(DictationMessage.Failed({ run, reason }))
      let end = () => {}
      let tellDropped = () => {}
      let dropped = false
      const ended = new Promise<void>((resolve) => { end = resolve })
      const gone = new Promise<void>((resolve) => { tellDropped = resolve })
      // Whatever the other one is doing, its microphone is off before this one asks for it.
      current?.drop()
      const mine: NonNullable<typeof current> = current = {
        run,
        recording: null,
        end,
        drop: () => {
          dropped = true
          mine.recording?.stop()
          tellDropped()
        }
      }
      yield* Effect.addFinalizer(() => Effect.sync(() => {
        dropped = true
        mine.recording?.stop()
        if (current === mine) current = null
      }))
      // Started here and now, not after a wait: Safari only allows it as part of the tap.
      const opening = record().catch(() => "failed" as const)
      const opened = yield* Effect.promise(() => opening.then((made) => {
        // Cancelled while the browser was still asking.
        if (dropped && typeof made !== "string") made.stop()
        return made
      }))
      if (dropped || typeof opened === "string") {
        fail(dropped || typeof opened !== "string" ? "" : SAY[opened])
        return yield* Queue.end(queue)
      }
      mine.recording = opened
      say(DictationMessage.StartedRecording({ run }))
      const began = performance.now()
      const clock = setInterval(() => {
        const seconds = Math.floor((performance.now() - began) / 1000)
        say(DictationMessage.Ticked({ run, seconds }))
        if (seconds >= LONGEST_TALK) end()
      }, 250)
      yield* Effect.promise(() => Promise.race([ended, gone])).pipe(Effect.ensuring(Effect.sync(() => clearInterval(clock))))
      if (dropped) {
        fail("")
        return yield* Queue.end(queue)
      }
      say(DictationMessage.StartedWriting({ run }))
      const audio = yield* Effect.promise(() => Promise.race([opened.finish().catch(() => "failed" as const), gone]))
      if (audio === undefined) fail("")
      else if (audio === null) fail(SAY.nothing)
      else if (audio === "failed") fail(SAY.failed)
      else {
        say(yield* backend.actAlone(api.dictation.write, { key: deviceKey, audio, languages: [...navigator.languages] }).pipe(
          Effect.timeout("32 seconds"),
          Effect.match({
            onSuccess: (words) => words === "" ? DictationMessage.Failed({ run, reason: SAY.nothing }) : DictationMessage.HeardWords({ run, words }),
            onFailure: (error) => DictationMessage.Failed({ run, reason: Cause.isTimeoutError(error) ? SAY.failed : error.reason })
          }),
          Effect.raceFirst(Effect.promise(() => gone).pipe(Effect.as(DictationMessage.Failed({ run, reason: "" }))))
        ))
      }
      return yield* Queue.end(queue)
    }))
  }))
}

const Finish = Command.make("Finish", { args: Run }, ({ run }) => Effect.sync(() => { if (current?.run === run) current.end() }))

/** A button that had the focus is gone, and another one of the same dictation takes it. */
const FocusPart = Command.make("FocusPart", { args: { id: Schema.String, part: Schema.String } }, ({ id, part }) =>
  Effect.callback<void>((resume) => {
    const frame = requestAnimationFrame(() => {
      const now = document.activeElement
      // A sheet that is open takes the focus itself when nothing has it.
      if (now === null || now === document.body || now.getAttribute("role") === "dialog") document.querySelector<HTMLElement>(`[data-dictation-id="${id}"] [data-dictation="${part}"]`)?.focus({ preventScroll: true })
      resume(Effect.void)
    })
    return Effect.sync(() => cancelAnimationFrame(frame))
  }))

/** What is in the field isn't all of it yet, so its form can't be sent. Gives a function that lets it go again. */
const holdForm = (node: HTMLElement, cancel: () => void): () => void => {
  const form = node.closest("form")
  const buttons = [...form?.querySelectorAll<HTMLElement>("button[type=submit]") ?? []]
  for (const button of buttons) button.inert = true
  const submit = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const key = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && form?.contains(event.target as Node)) submit(event)
    // Before the sheet around it hears that and closes.
    if (event.key === "Escape") {
      submit(event)
      cancel()
    }
  }
  form?.addEventListener("submit", submit, true)
  addEventListener("keydown", key, true)
  return () => {
    for (const button of buttons) button.inert = false
    form?.removeEventListener("submit", submit, true)
    removeEventListener("keydown", key, true)
  }
}

const Phase = Schema.Literals(["recording", "writing", "landing"])

/** The strip of paper. Once there are words it writes them into the field it stands under, and says when they are there. */
const DrawStrip = Mount.makeStream(
  "DrawStrip",
  { args: { phase: Phase, words: Schema.String } },
  (node: HTMLElement, first, changes) => Stream.callback<"landed" | "cancel">((queue) =>
    Effect.gen(function*() {
      let stopLanding = () => {}
      let landing = false
      const strip = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const letGo = holdForm(node, () => { if (!landing) Queue.offerUnsafe(queue, "cancel") })
          return { ...paperStrip(node, level), letGo }
        }),
        (made) => Effect.sync(() => {
          stopLanding()
          made.letGo()
          made.stop()
        })
      )
      const show = (next: typeof first) => {
        strip.set(next.phase)
        if (next.phase !== "landing" || landing) return
        landing = true
        const done = () => { Queue.offerUnsafe(queue, "landed") }
        const field = node.closest("[data-frame]")?.querySelector("textarea") ?? null
        if (field === null) return done()
        stopLanding = landWords(field, strip, next.words, LONGEST_REQUEST, done)
        // With a finger this would bring up the keyboard.
        if (matchMedia("(pointer: fine)").matches) {
          field.focus({ preventScroll: true })
          field.setSelectionRange(field.value.length, field.value.length)
        }
      }
      show(first)
      yield* changes.pipe(Stream.runForEach((next) => Effect.sync(() => show(next))))
    }))
)

const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

const runOf = ({ count, id }: { readonly count: number; readonly id: string }) => `${id} ${count}`

/** The button that takes down what someone says. It belongs in the row under a text field, both inside one `data-frame`. */
export const Dictation = Html.component({
  name: "Dictation",
  props: Schema.Struct({}),
  model: Schema.Struct({
    id: Schema.String,
    can: Schema.Boolean,
    phase: Schema.Literals(["idle", "opening", "recording", "writing", "landing"]),
    /** Counts its dictations: what one that was cancelled still says is not for the next. */
    count: Schema.Number,
    seconds: Schema.Number,
    words: Schema.String,
    trouble: Schema.String
  }),
  message: DictationMessage,
  restore: false
}).make({
  init: () => ({ id: crypto.randomUUID(), can: canRecord(), phase: "idle" as const, count: 0, seconds: 0, words: "", trouble: "" }),
  update: {
    ClickedStart: ($) => {
      if ($.model.phase !== "idle") return $.model
      const count = $.model.count + 1
      return $.evolve({ phase: () => "opening" as const, count, seconds: 0, words: "", trouble: "" }).run(Dictate.make({ run: runOf({ ...$.model, count }) }))
    },
    StartedRecording: ($, { run }) =>
      run !== runOf($.model) || $.model.phase !== "opening" ? $.model : $.evolve({ phase: () => "recording" as const }).run(FocusPart.make({ id: $.model.id, part: "done" }).pipe(Command.asNoop)),
    Ticked: ($, { run, seconds }) => run !== runOf($.model) || seconds === $.model.seconds ? $.model : $.evolve({ seconds }),
    ClickedDone: ($) => $.evolve({}).run(Finish.make({ run: runOf($.model) }).pipe(Command.asNoop)),
    ClickedCancel: ($) =>
      $.model.phase === "idle" || $.model.phase === "landing"
        ? $.model
        : $.evolve({ phase: () => "idle" as const }).run(Command.interrupt(Dictate)).run(FocusPart.make({ id: $.model.id, part: "start" }).pipe(Command.asNoop)),
    StartedWriting: ($, { run }) =>
      run !== runOf($.model) || $.model.phase !== "recording" ? $.model : $.evolve({ phase: () => "writing" as const }).run(FocusPart.make({ id: $.model.id, part: "cancel" }).pipe(Command.asNoop)),
    HeardWords: ($, { run, words }) => run !== runOf($.model) || $.model.phase !== "writing" ? $.model : $.evolve({ phase: () => "landing" as const, words }),
    Failed: ($, { run, reason }) =>
      run !== runOf($.model) || $.model.phase === "idle"
        ? $.model
        : reason === "" ? $.evolve({ phase: () => "idle" as const }) : $.evolve({ phase: () => "idle" as const, trouble: reason }).run(FocusPart.make({ id: $.model.id, part: "start" }).pipe(Command.asNoop)),
    LandedWords: ($, { run }) => run !== runOf($.model) || $.model.phase !== "landing" ? $.model : $.evolve({ phase: () => "idle" as const, words: "" })
  },
  view: (h, model) => {
    const { phase } = model
    const live = phase === "recording" || phase === "writing" || phase === "landing"
    const run = runOf(model)
    return h.div.class("dictation").attr("data-dictation-id", model.id)
      .children(
        !live && model.can && Button(h, { variant: "ghost", size: "icon", disabled: phase === "opening", onPress: DictationMessage.ClickedStart() })
          .attrs({ "aria-label": SAY.start, title: SAY.start, "data-dictation": "start" }).children(Mic(h)),
        live && h.div.key("saying").class("saying").attr("data-phase", phase).children(
          h.div.key("cancel").class("saying-part").children(
            Button(h, { variant: "ghost", size: "icon", onPress: DictationMessage.ClickedCancel() }).attrs({ "aria-label": SAY.cancel, title: SAY.cancel, "data-dictation": "cancel" }).children(Icon(h, { name: "close" }))
          ),
          h.div.key("strip").class("saying-strip").onMount(DrawStrip({ phase, words: model.words }).pipe(Mount.map((what) => what === "landed" ? DictationMessage.LandedWords({ run }) : DictationMessage.ClickedCancel()))),
          phase === "recording" && h.span.key("time").attr("aria-hidden", "true").class("saying-part saying-time font-mono text-xs tabular-nums text-muted-foreground").children(time(model.seconds)),
          phase === "recording" && h.div.key("done").class("saying-part").children(
            Button(h, { onPress: DictationMessage.ClickedDone() }).attr("data-dictation", "done").children(SAY.done)
          ),
          // They keep their place while the words land, so the strip does too.
          phase !== "recording" && h.span.key("writing").attr("aria-hidden", "true").class("saying-part px-1.5 text-sm text-muted-foreground").children(SAY.writing)
        ),
        h.span.key("said").attr("role", "status").class("sr-only").children(phase === "recording" ? SAY.listening : phase === "writing" ? SAY.writing : ""),
        model.trouble !== "" && h.p.key("trouble").attr("role", "alert").class("saying-trouble text-sm text-destructive-text").children(model.trouble)
      )
  }
}).pipe(Component.provide([Dictate.layer]))
