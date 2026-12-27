import { type ConversationId, configure, defineTask, SubmissionSettled } from "@earendil-works/pi-durable"
import { Effect } from "effect"
import { report } from "../convex/report"
import { firstLooks, type Look, nextLooks, readTurn, type Seen, type ToPlay, type Turn, turnsOf, type Verdict, verdictOf } from "../shared/playtest"
import { modelOf } from "./models"
import { machine } from "./outside"
import { type Around, answer, begin, endOf, plain, Player, shelve, take } from "./talk"

/** A version that works, as the machine gave it back. */
export interface Version {
  readonly source: string
  readonly title: string | null
  readonly js: string
  readonly css: string
  readonly screenshot: string | null
  readonly facts: ReadonlyArray<string>
}

type Input = { readonly version: string; readonly before: Array<string> }
type Open = { readonly talk: ConversationId; readonly session: string }
type Step =
  | { readonly phase: "begin" }
  | { readonly phase: "open"; readonly talk: ConversationId }
  | Open & { readonly phase: "turn"; readonly at: number }
  | Open & { readonly phase: "act"; readonly at: number; readonly who: string; readonly actions: Array<any> }
  | { readonly phase: "close"; readonly talk: ConversationId; readonly session: string | null; readonly verdict: Result; readonly failed: string | null }
/** Null when nobody could play it: a busy machine or a model that doesn't answer never stops an app from coming out. */
type Result = { readonly problems: Array<string>; readonly bad: number } | null

const jsonOf = (verdict: Verdict): Result => ({ problems: [...verdict.problems], bad: verdict.bad })
const turnIn = (reply: string): Turn | null => {
  try {
    return readTurn(reply)
  } catch {
    return null
  }
}

/** A model uses the app as two people and says what is wrong with it. */
export const playTask = (around: Around) => {
  const { job, shelf } = around
  const end = endOf(around)
  const toPlay = (input: Input, facts: ReadonlyArray<string>): ToPlay => ({ request: job.request, change: job.change, rows: job.rows, facts, before: input.before })
  /** Null is what the machine says itself, when it is busy or the phones are gone. */
  const call = (path: string, body: unknown, seconds: number): Promise<{ readonly value: unknown } | { readonly reason: string }> =>
    Effect.runPromise(machine(path, body, Math.max(1, Math.min(seconds * 1000, end - Date.now()))).pipe(
      Effect.map((value) => ({ value })),
      Effect.catch(({ reason }) => Effect.succeed({ reason }))
    ))
  return defineTask<Input, Step, Result>({
    name: "pecu.play",
    version: 1,
    initial: () => ({ phase: "begin" }),
    phases: {
      begin: (_task, runtime, context) =>
        runtime.commit(async (tx) => ({ status: "running", checkpoint: { phase: "open", talk: await begin(tx, runtime, "player", [Player, plain(shelf)]) } }), context),

      // Cut off here, it opens the app again. The machine closes phones nobody comes back for.
      open: async (task, runtime, context) => {
        const { talk } = task.state.checkpoint
        const { css, facts, js } = JSON.parse(await shelf.get(task.input.version) ?? "{}") as Version
        const opened = await call("/play/open", { js, css, rows: job.rows }, 110)
        if ("reason" in opened || opened.value === null) {
          const failed = "reason" in opened ? opened.reason : "The machine is busy"
          return runtime.commit(() => ({ status: "running", checkpoint: { phase: "close", talk, session: null, verdict: null, failed } }), context)
        }
        const { seen, session } = opened.value as { session: string; seen: Seen }
        const content = await shelve(shelf, `play/${task.id}/1`, firstLooks(toPlay(task.input, facts), seen))
        const handle = await take(runtime, talk, context)
        await runtime.commit(async (tx) => {
          await handle.admit(tx, { type: "input", content, notify: { taskId: runtime.taskId, key: "turn 1" } })
          return { status: "sleeping", signals: [SubmissionSettled.key("turn 1")], until: end, checkpoint: { phase: "turn", talk, session, at: 1 } }
        }, context)
      },

      turn: async (task, runtime, context) => {
        const { at, session, talk } = task.state.checkpoint
        const said = await answer(runtime, `turn ${at}`, context)
        const turn = said !== null && "reply" in said ? turnIn(said.reply) : null
        const over = turn !== null && (turn.done === true || at === turnsOf(toPlay(task.input, [])))
        await runtime.commit(() => ({
          status: "running",
          checkpoint: turn === null || over
            ? { phase: "close", talk, session, verdict: turn === null ? null : jsonOf(verdictOf(turn)), failed: said === null || turn !== null ? null : "reason" in said ? said.reason : "not JSON" }
            : { phase: "act", talk, session, at, who: turn.who ?? "Ada", actions: [...turn.actions ?? []] }
        }), context)
      },

      act: async (task, runtime, context) => {
        const { actions, at, session, talk, who } = task.state.checkpoint
        let done = await call("/play/act", { session, who, actions: task.restarts === undefined ? actions : [] }, 60)
        // Cut off half way, nobody knows what was done of it, and a second time would add everything twice. So it only looks, once
        // the machine is through with the first.
        for (let again = 0; task.restarts !== undefined && again < 12 && "value" in done && done.value === null; again++) {
          await Effect.runPromise(Effect.sleep("3 seconds"))
          done = await call("/play/act", { session, who, actions: [] }, 60)
        }
        if ("reason" in done || done.value === null) {
          const failed = "reason" in done ? done.reason : "The phones are gone"
          return runtime.commit(() => ({ status: "running", checkpoint: { phase: "close", talk, session, verdict: null, failed } }), context)
        }
        const seen = done.value as Seen
        const last = at + 1 === turnsOf(toPlay(task.input, []))
        const wide = last ? await call("/play/wide", { session }, 45) : null
        if (wide !== null && "reason" in wide) {
          return runtime.commit(() => ({ status: "running", checkpoint: { phase: "close", talk, session, verdict: null, failed: wide.reason } }), context)
        }
        const looks: ReadonlyArray<Look> = nextLooks(
          task.restarts === undefined ? seen : { ...seen, notes: [...seen.notes, "The line broke off, so look how much of it was done."] },
          who, typeof wide?.value === "string" ? wide.value : null, last
        )
        const content = await shelve(shelf, `play/${task.id}/${at + 1}`, looks)
        const handle = await take(runtime, talk, context)
        const key = `turn ${at + 1}`
        await runtime.commit(async (tx) => {
          await handle.admit(tx, { type: "input", content, notify: { taskId: runtime.taskId, key } })
          if (last) await configure(tx, talk, { model: modelOf("judge") })
          return { status: "sleeping", signals: [SubmissionSettled.key(key)], until: end, checkpoint: { phase: "turn", talk, session, at: at + 1 } }
        }, context)
      },

      close: async (task, runtime, context) => {
        const { failed, session, talk, verdict } = task.state.checkpoint
        await (await take(runtime, talk, context)).abort(context)
        if (session !== null) await Effect.runPromise(machine("/play/close", { session }, 45_000).pipe(Effect.ignore))
        // Out of time is no failure of the playing.
        if (failed !== null && Date.now() < end) await report("PlaytestFailed", { where: "build", reason: failed })
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: verdict } }), context)
      }
    },
    abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context)
  })
}
