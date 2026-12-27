import { type ConversationId, defineTask, SubmissionSettled } from "@earendil-works/pi-durable"
import { askName, NAME_SECONDS, readName } from "../shared/naming"
import { tell } from "./outside"
import { type Around, answer, begin, endOf, Namer, plain, take } from "./talk"

type Step =
  | { readonly phase: "begin" }
  | { readonly phase: "ask"; readonly talk: ConversationId }
  | { readonly phase: "said"; readonly talk: ConversationId }

const nameIn = (reply: string) => {
  try {
    return readName(reply)
  } catch {
    return null
  }
}

/** Names a new app while it is still being written. Without a name of its own the app takes the one that comes with its code. */
export const nameTask = (around: Around) =>
  defineTask<null, Step, null>({
    name: "pecu.name",
    version: 1,
    initial: () => ({ phase: "begin" }),
    phases: {
      begin: (_task, runtime, context) =>
        runtime.commit(async (tx) => ({ status: "running", checkpoint: { phase: "ask", talk: await begin(tx, runtime, "namer", [Namer, plain(around.shelf)]) } }), context),
      ask: async (task, runtime, context) => {
        const { talk } = task.state.checkpoint
        const handle = await take(runtime, talk, context)
        await runtime.commit(async (tx) => {
          await handle.admit(tx, { type: "input", content: askName(around.job.request), notify: { taskId: runtime.taskId, key: "name" } })
          return { status: "sleeping", signals: [SubmissionSettled.key("name")], until: Math.min(runtime.now() + NAME_SECONDS * 1000, endOf(around)), checkpoint: { phase: "said", talk } }
        }, context)
      },
      said: async (task, runtime, context) => {
        const said = await answer(runtime, "name", context)
        const named = said !== null && "reply" in said ? nameIn(said.reply) : null
        const { appId, build, changeId } = around.job
        if (named !== null) await tell({ appId, changeId, build, type: "name", ...named }, 4)
        await (await take(runtime, task.state.checkpoint.talk, context)).abort(context)
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context)
      }
    },
    abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context)
  })
