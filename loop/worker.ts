import { DurableObject } from "cloudflare:workers"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import { DurableObjectSqliteDatabase } from "@earendil-works/chord/sqlite/cloudflare"
import { createRegistry, defineDoc, defineExtension, Harness, type Report, type TaskId, type Wake } from "@earendil-works/pi-durable"
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite"
import { Option, Schema } from "effect"
import { report } from "../convex/report"
import { Job } from "../shared/loop"
import { writtenAt } from "../shared/making"
import { buildTask, KEEP_MS, Unwanted } from "./build"
import { type Hearing, modelsFor } from "./models"
import { nameTask } from "./name"
import { tell } from "./outside"
import { playTask } from "./play"
import { openShelf } from "./shelf"
import { type Around, Namer, plain, Player, Writer } from "./talk"

interface Env {
  readonly LOOP: DurableObjectNamespace<Loop>
}

const context = BACKGROUND_CONTEXT
/** An object that stopped half way starts again within this time. The alarm also keeps one that works from being put away. */
const HEARTBEAT_MS = 10_000

/** The build itself stops telling Convex after `KEEP_MS`. When it can't even run any more, everything goes this much later. */
const GONE_MS = KEEP_MS + 10 * 60_000

/** The one build this object is for. */
const Doing = defineDoc<{ task: number | null }>({ kind: "pecu.doing", version: 1, scope: "session", initial: () => ({ task: null }), checkpointWhen: () => true })

/** What each call to the model came to, in dollars. Pi counts too, but not the end of a call that was stopped. */
const Bill = defineDoc<{ calls: Record<string, number> }>({ kind: "pecu.bill", version: 1, scope: "session", initial: () => ({ calls: {} }), checkpointWhen: () => true })

/** One version of one app. It has a job from the moment it answers until Convex has the result, and then nothing at all. */
export class Loop extends DurableObject<Env> {
  #harness: Promise<Harness> | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    void ctx.blockConcurrencyWhile(async () => {
      if (!this.#kept() || await this.#tooLate()) return
      await this.#arm()
      // One that can't be opened may not end this object as well: Cloudflare gives up on an alarm that fails a few times.
      await this.#open().catch(() => undefined)
    })
  }

  /** Resolves once the job is written down and an alarm will start it again. The same one twice is one job. */
  async build(job: Job): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      if (this.#kept()) return
      await this.#arm()
      const shelf = await openShelf(new DurableObjectSqliteDatabase(this.ctx.storage))
      await shelf.put("until", String(job.until))
      await shelf.put("job", JSON.stringify({ began: Date.now(), job }))
      await this.#open()
    })
  }

  override async alarm(): Promise<void> {
    if (!this.#kept() || await this.#tooLate()) return
    await this.#arm()
    const harness = await this.#open().catch(() => null)
    if (harness === null) return
    // An alarm can be a moment early. Pi only names a sleep once, so this one has to be asked for again.
    await this.#arm(harness.wake())
    harness.resume()
  }

  /** Whether it has a job. */
  #kept(): boolean {
    const { sql } = this.ctx.storage
    return sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'shelf'").toArray().length > 0 && sql.exec("SELECT 1 FROM shelf WHERE key = 'job'").toArray().length > 0
  }

  /**
   * Looks at the clock without Pi. After a release that Pi or the build can't read an older session with, nothing in there runs any
   * more, and what people typed would stay for good.
   */
  async #tooLate(): Promise<boolean> {
    const [row] = this.ctx.storage.sql.exec<{ text: string }>("SELECT text FROM shelf WHERE key = 'until'").toArray()
    if (row === undefined || Date.now() < Number(row.text) + GONE_MS) return false
    await report("BuildStuck", { where: "build" })
    await this.ctx.storage.deleteAll()
    await this.ctx.storage.deleteAlarm()
    return true
  }

  async #arm(wake?: Wake): Promise<void> {
    await this.ctx.storage.setAlarm(Math.min(Date.now() + HEARTBEAT_MS, wake?.at ?? Infinity))
  }

  #open(): Promise<Harness> {
    return this.#harness ??= this.#start().catch((error: unknown) => {
      this.#harness = null
      throw error
    })
  }

  /** Goes on with the job there is. */
  async #start(): Promise<Harness> {
    const database = new DurableObjectSqliteDatabase(this.ctx.storage)
    const shelf = await openShelf(database)
    const { began, job } = JSON.parse(await shelf.get("job") ?? "null") as { began: number; job: Job }

    let harness: Harness
    let building: TaskId<null>
    const around: Around = {
      job, shelf, began,
      cost: async () => Object.values((await harness.snapshot(Bill, context))?.calls ?? {}).reduce((sum, dollars) => sum + dollars, 0)
    }
    const Name = nameTask(around)
    const Play = playTask(around)
    const Build = buildTask(around, Name, Play)
    const registry = createRegistry()
    for (const extension of [defineExtension({ name: "pecu", tasks: [Name, Play, Build] }), plain(shelf), Writer, Player, Namer]) registry.install(extension)

    harness = await Harness.open(await SqliteStorage.open(database), {
      models: modelsFor(job, this.#hear(job, () => harness, () => building)),
      registry,
      identity: { attribution: null },
      settings: {
        extensions: [],
        retry: { enabled: true, maxRetries: 2, baseDelayMs: 1000 },
        compaction: { enabled: false },
        progress: { partialIntervalMs: 500 },
        // Every step looks at the clock first, so the time ends it, and Convex always hears the end.
        restartLimit: Infinity
      },
      onWake: (wake) => void this.#arm(wake).catch(() => this.ctx.abort("The alarm could not be set")),
      onReport: (one: Report) => void this.ctx.waitUntil(report("BuildFailed", { where: "build", kind: job.changeId === null ? "new" : "change", reason: one.kind }))
    }, context)
    const root = await harness.root(context)
    building = await root.commit(async (tx) => {
      const doing = await tx.doc(Doing)
      const task = doing.task as TaskId<null> | null ?? await tx.createTask(Build, null, { ownership: { kind: "conversation" } })
      doing.task = task
      return task
    }, context)
    // A broken storage ends Pi's session. A new object picks it up from the alarm.
    void harness.closed.then((ended) => { if (ended.kind === "failed") this.ctx.abort("The session failed") })
    void harness.waitForTask(building, context).then(async ({ state }) => {
      // Pi ended it, not the build itself, so Convex hasn't heard. An object that starts again comes back here.
      if (state.outcome.status !== "completed") {
        const { appId, build, changeId } = job
        if (await tell({ appId, build, changeId, type: "end", cost: await around.cost(), made: null }, 6) === null) throw new Error("Convex is away")
      }
      await this.#forget(harness)
    }).catch(() => this.ctx.abort("It could not be put away"))
    harness.resume()
    return harness
  }

  /** Everything goes, also what people typed. An object that stops before the end of this finds a finished build and does it again. */
  async #forget(harness: Harness): Promise<void> {
    await harness.close(context)
    await this.ctx.storage.deleteAll()
    await this.ctx.storage.deleteAlarm()
    this.#harness = null
  }

  #hear(job: Job, harness: () => Harness, building: () => TaskId<null>): Hearing {
    const note = (call: string, dollars: number, withinMs?: number) =>
      harness().commit(async (tx) => { (await tx.doc(Bill)).calls[call] = dollars }, context, withinMs === undefined ? undefined : { persistence: { kind: "deferred", withinMs } })
    let noted = 0
    let last = 0
    let telling: Promise<unknown> | null = null
    return {
      cost: (call, dollars) => {
        if (Date.now() - noted < 250) return
        noted = Date.now()
        void note(call, dollars, 500).catch(() => undefined)
      },
      costs: (call, dollars) => note(call, dollars).catch(() => undefined),
      // Tells the page how far it is, at most twice a second and one at a time, so it can't fall behind.
      characters: (count) => {
        if (telling !== null || Date.now() - last < 500) return
        last = Date.now()
        telling = tell({ appId: job.appId, changeId: job.changeId, build: job.build, type: "written", written: writtenAt(count) }, 1)
          .then(async (wanted) => { if (wanted === false) await harness().signal(building(), Unwanted, "now", {}, context) })
          .catch(() => undefined)
          .finally(() => { telling = null })
      },
      told: async () => telling
    }
  }
}

const same = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = await Promise.all([a, b].map((text) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))))
  return crypto.subtle.timingSafeEqual(x as ArrayBuffer, y as ArrayBuffer)
}

const nothing = () => new Response("Not found", { status: 404 })

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (request.method === "GET" && pathname === "/health") return Response.json({ ok: true })
    const secret = process.env.PECU_LOOP_SECRET
    if (request.method !== "POST" || pathname !== "/build" || !secret) return nothing()
    if (!await same(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) return nothing()
    const job = Schema.decodeUnknownOption(Job)(await request.json().catch(() => null))
    if (Option.isNone(job)) return nothing()
    await env.LOOP.get(env.LOOP.idFromName(`${job.value.appId}/${job.value.build}`)).build(job.value)
    return new Response(null, { status: 202 })
  }
} satisfies ExportedHandler<Env>
