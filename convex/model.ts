import { Data, Effect, Schedule } from "effect"

export class ModelFailed extends Data.TaggedError("ModelFailed")<{ readonly reason: string; readonly again: boolean }> {}

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant"
  readonly content: string
}

/** GPT-6.3 Astra on low effort, through OpenRouter. */
export const ask = (messages: ReadonlyArray<ChatMessage>, options: { readonly maxTokens: number; readonly schema?: object }) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal,
        headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "openai/gpt-6.3-astra",
          reasoning: { effort: "low" },
          max_tokens: options.maxTokens,
          messages,
          ...(options.schema === undefined ? {} : {
            response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: options.schema } }
          })
        })
      })
      const body = await response.json() as {
        choices?: ReadonlyArray<{ message?: { content?: string } }>
        error?: { message?: string }
      }
      const text = body.choices?.[0]?.message?.content
      if (!response.ok || text === undefined || text === "") {
        throw new ModelFailed({
          reason: response.ok ? "empty reply" : `status ${response.status}`,
          again: response.status === 429 || response.status >= 500 || response.ok
        })
      }
      return text
    },
    catch: (error) => error instanceof ModelFailed ? error : new ModelFailed({ reason: error instanceof Error ? error.name : "unknown", again: true })
  }).pipe(
    Effect.timeoutOrElse({ duration: "150 seconds", orElse: () => Effect.fail(new ModelFailed({ reason: "No reply in 150 seconds", again: false })) }),
    Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2, while: (error) => error.again })
  )
