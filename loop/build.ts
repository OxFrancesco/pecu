import type { Context } from "@earendil-works/chord/context"
import { type ConversationId, defineSignal, defineTask, type NextTaskState, SubmissionSettled, type TaskId, type TaskRuntime, type Tx } from "@earendil-works/pi-durable"
import { report } from "../convex/report"
import { applyReply } from "../shared/edits"
import { ATTEMPTS, CHANGE_PLAYS, firstMessage, fixMessage, PLAYS, POLISH_MS } from "../shared/making"
import type { nameTask } from "./name"
import { BuilderFailed, tell, tryOut } from "./outside"
import type { playTask, Version } from "./play"
import { type Around, answer, begin, endOf, plain, take, Writer } from "./talk"

/** Nobody waits for it any more. Convex says so, also while the first version is being written. */
export const Unwanted = defineSignal({ name: "pecu.unwanted", version: 1, schema: { type: "object" } })

/** Where a build is. The files are on the shelf, under the attempt that wrote them. */
type Progress = {
  readonly writer: ConversationId
  readonly name: TaskId<null> | null
  readonly attempt: number
  readonly title: string | null
  /** The attempt whose file is the current one. Null is the one it started from. */
  readonly source: number | null
  /** The best version that works so far. Only one that was played and found better takes its place. */
  readonly best: number | null
  readonly plays: number
  /** How bad the best one is. Null while nobody could play one. */
  readonly bad: number | null
  readonly stage: string
  readonly problems: Array<string>
  /** What the last one who played it found, also while a fix for it doesn't compile yet. */
  readonly found: Array<string>
}

/** Why it is over. */
type Why =
  | { readonly kind: "done" | "late" | "unwanted" }
  | { readonly kind: "failed"; readonly what: "ModelFailed" | "BuilderFailed" | "BuildFailed"; readonly reason: string }

type Step =
  | { readonly phase: "begin" }
  | { readonly phase: "ask"; readonly so: Progress }
  | { readonly phase: "said"; readonly so: Progress }
  | { readonly phase: "check"; readonly so: Progress }
  | { readonly phase: "played"; readonly so: Progress; readonly play: TaskId<{ problems: Array<string>; bad: number } | null> }
  | { readonly phase: "stop"; readonly so: Progress | null; readonly why: Why }
  | { readonly phase: "count"; readonly so: Progress | null; readonly why: Why }
  | { readonly phase: "hand"; readonly best: number | null; readonly cost: number; readonly tries: number }

type Runtime = TaskRuntime<null, Step, null, object>
type Next = NextTaskState<Step, null>
/** What a step leads to, or how to write it down when more has to go into the same commit. */
type Then = Next | ((tx: Tx) => Promise<Next>)

const sourceAt = (attempt: number) => `source/${attempt}`
const versionAt = (attempt: number) => `version/${attempt}`
const go = (checkpoint: Step): Next => ({ status: "running", checkpoint })
const over = (so: Progress | null, why: Why): Next => go({ phase: "stop", so, why })

/** How long after nobody waits any more it still tries to hand it over. Then what people typed goes, heard or not. */
export const KEEP_MS = 60 * 60_000

/** Writes an app, has it checked and played, and sends it back until it is good or the time is up. */
export const buildTask = (around: Around, Name: ReturnType<typeof nameTask>, Play: ReturnType<typeof playTask>) => {
  const { job, shelf } = around
  const about = { appId: job.appId, changeId: job.changeId, build: job.build }
  const isNew = job.changeId === null
  const kind = isNew ? "new" : "change"
  const end = endOf(around)

  /** False only when Convex says so. When it can't be reached the work goes on: it may well be back before the end. */
  const wanted = async (step: "writing" | "testing" | "fixing", title: string | null) =>
    await tell({ ...about, type: "step", step, title }, 4) !== false

  /** Whatever goes wrong in a step, Convex still hears the end of it, with the best version there is. */
  const during = <C extends Step>(work: (checkpoint: C, runtime: Runtime, context: Context) => Promise<Then>) =>
    async (task: { readonly state: { readonly checkpoint: C } }, runtime: Runtime, context: Context) => {
      const { checkpoint } = task.state
      const so = "so" in checkpoint ? checkpoint.so : null
      let next: Then
      try {
        next = Date.now() >= end ? over(so, { kind: "late" }) : await work(checkpoint, runtime, context)
      } catch (error) {
        if (runtime.signal.aborted) throw error
        next = over(so, { kind: "failed", what: "BuildFailed", reason: error instanceof Error ? error.name : "unknown" })
      }
      await runtime.commit((tx) => typeof next === "function" ? next(tx) : next, context)
    }

  return defineTask<null, Step, null>({
    name: "pecu.build",
    version: 1,
    initial: () => ({ phase: "begin" }),
    phases: {
      begin: during(async (_, runtime) => {
        if (!await wanted("writing", null)) return over(null, { kind: "unwanted" })
        return async (tx) => {
          const writer = await begin(tx, runtime, "writer", [Writer, plain(shelf)])
          // An app that didn't work the first time keeps the name it has.
          const name = isNew && job.title === "" ? await tx.createTask(Name, null, { ownership: { kind: "task", taskId: runtime.taskId } }) : null
          return go({ phase: "ask", so: { writer, name, attempt: 0, title: null, source: null, best: null, plays: 0, bad: null, stage: "reply", problems: [], found: [] } })
        }
      }),

      ask: during(async ({ so }, runtime, context) => {
        const { attempt, bad, best, plays, problems, stage, title, writer } = so
        if (attempt > 0 && !await wanted("fixing", title)) return over(so, { kind: "unwanted" })
        if (attempt >= ATTEMPTS || (best !== null && Date.now() - around.began > POLISH_MS)) return over(so, { kind: "done" })
        const handle = await take(runtime, writer, context)
        const key = `reply ${attempt}`
        const content = attempt === 0 ? firstMessage(job) : fixMessage({ stage, problems, plays, bad: bad ?? Infinity })
        return async (tx) => {
          await handle.admit(tx, { type: "input", content, notify: { taskId: runtime.taskId, key } })
          return {
            status: "sleeping", until: end, checkpoint: { phase: "said", so },
            signals: [SubmissionSettled.key(key), ...(attempt === 0 ? [Unwanted.key("now")] : [])]
          }
        }
      }),

      said: during(async ({ so }, runtime, context) => {
        if (so.attempt === 0 && (await runtime.readSignal(Unwanted, "now", context))?.kind === "value") return over(so, { kind: "unwanted" })
        const said = await answer(runtime, `reply ${so.attempt}`, context)
        if (said === null) return over(so, { kind: "late" })
        if ("reason" in said) return over(so, so.best === null ? { kind: "failed", what: "ModelFailed", reason: said.reason } : { kind: "done" })
        const applied = applyReply(said.reply, so.source === null ? job.source : await shelf.get(sourceAt(so.source)))
        if (!applied.ok) return go({ phase: "ask", so: { ...so, attempt: so.attempt + 1, stage: "reply", problems: [applied.error] } })
        await shelf.put(sourceAt(so.attempt), applied.source)
        return go({ phase: "check", so: { ...so, source: so.attempt, title: applied.title ?? so.title } })
      }),

      check: during(async ({ so }, runtime) => {
        if (!await wanted("testing", so.title)) return over(so, { kind: "unwanted" })
        const source = await shelf.get(sourceAt(so.attempt)) ?? ""
        const built = await tryOut(source, job.rows, Math.max(1, end - Date.now()))
        if (built === null) return over(so, { kind: "late" })
        if (built instanceof BuilderFailed) return over(so, so.best === null ? { kind: "failed", what: "BuilderFailed", reason: built.reason } : { kind: "done" })
        if (!built.ok) return go({ phase: "ask", so: { ...so, attempt: so.attempt + 1, stage: built.stage, problems: [...built.errors] } })
        const version: Version = { source, title: so.title, js: built.js, css: built.css, screenshot: built.screenshot, facts: built.facts ?? [] }
        await shelf.put(versionAt(so.attempt), JSON.stringify(version))
        // It works, so from here on there is something to give them, whatever happens to the playing.
        const works = { ...so, best: so.best ?? so.attempt }
        // Playing costs something too, so not for one that was deleted in the meantime.
        if (!await wanted("testing", so.title)) return over(works, { kind: "unwanted" })
        return async (tx) => {
          const play = await tx.createTask(Play, { version: versionAt(so.attempt), before: so.found }, { ownership: { kind: "task", taskId: runtime.taskId } })
          return { status: "waiting", on: [play], policy: "allSettled", checkpoint: { phase: "played", so: { ...works, plays: so.plays + 1 }, play } }
        }
      }),

      played: during(async ({ play, so }, runtime, context) => {
        const [outcome] = await runtime.outcomes([play], context)
        const played = outcome?.status === "completed" ? outcome.result : null
        // One that couldn't be played never takes the place of one that was.
        const best = played !== null && played.bad < (so.bad ?? Infinity) ? so.attempt : so.best
        const now = { ...so, best, bad: played === null ? so.bad : Math.min(so.bad ?? Infinity, played.bad) }
        if (played === null || played.bad === 0 || so.plays >= (isNew ? PLAYS : CHANGE_PLAYS)) return over(now, { kind: "done" })
        return go({ phase: "ask", so: { ...now, attempt: so.attempt + 1, stage: "play", problems: played.problems, found: played.problems } })
      }),

      /** Nothing may still run up costs when they are counted. */
      stop: async (task, runtime, context) => {
        const { so, why } = task.state.checkpoint
        if (so !== null) await (await take(runtime, so.writer, context)).abort(context)
        const name = so?.name ?? null
        const handsOver = so !== null && so.best !== null && why.kind !== "unwanted"
        if (name !== null && !handsOver) await runtime.abortOwned(name, context)
        const checkpoint: Step = { phase: "count", so, why }
        await runtime.commit(() => name !== null && handsOver ? { status: "waiting", on: [name], policy: "allSettled", checkpoint } : go(checkpoint), context)
      },

      count: async (task, runtime, context) => {
        const { so, why } = task.state.checkpoint
        const best = why.kind === "unwanted" ? null : so?.best ?? null
        if (why.kind === "failed") await report(why.what, { where: "build", kind, reason: why.reason })
        // Only how many problems and where: their text can quote what people typed.
        else if (why.kind !== "unwanted" && best === null) {
          await report("NeverWorked", { where: "build", kind, stage: why.kind === "late" ? "time" : so?.stage ?? "reply", problems: String(why.kind === "late" ? 0 : so?.problems.length ?? 0) })
        }
        const cost = await around.cost()
        await runtime.commit(() => go({ phase: "hand", best, cost, tries: 0 }), context)
      },

      hand: async (task, runtime, context) => {
        const { best, cost, tries } = task.state.checkpoint
        const version = best === null ? null : JSON.parse(await shelf.get(versionAt(best)) ?? "null") as Version | null
        const made = version === null ? null : { title: version.title, source: version.source, js: version.js, css: version.css, screenshot: version.screenshot }
        const heard = await tell({ ...about, type: "end", cost, made }, 1) !== null
        const lost = !heard && Date.now() > job.until + KEEP_MS
        if (lost) await report("EndNotHeard", { where: "build", kind })
        await runtime.commit(() =>
          heard || lost
            ? { status: "terminal", outcome: { status: "completed", result: null } }
            : { status: "sleeping", until: Date.now() + Math.min(60_000, 1000 * 2 ** tries), checkpoint: { phase: "hand", best, cost, tries: tries + 1 } }, context)
      }
    },
    abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context)
  })
}
