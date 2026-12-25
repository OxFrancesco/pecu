import * as Sentry from "@sentry/browser"
import { AuthClient, defaultStorage } from "@convex-dev/auth/browser"
import { startAuthentication, startRegistration } from "@simplewebauthn/browser"
import { ConvexClient, ConvexHttpClient } from "convex/browser"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { Context, Effect, Layer, Queue, Schema, Stream } from "effect"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { deviceKey, forgetAccount, forgetApps, forgetPictures, hasSession, keepLinkSecret, keptFace, linkSecret, newPasskeyName, passkeyName, rememberPasskeyName } from "./device.ts"

/** A failed request, with words for the person using the site. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {}

const refusal = (error: unknown): Refused => {
  if (error instanceof Refused) return error
  if (error instanceof ConvexError && typeof error.data === "string") return new Refused({ reason: error.data })
  // Convex quotes the arguments it refused, which are what someone typed: only the kind of failure is reported.
  Sentry.captureException(new Error(`Convex: ${/\b[A-Z]\w*Error\b/.exec(String(error))?.[0] ?? "request failed"}`))
  return new Refused({ reason: COPY.signIn.wentWrong })
}

type Renewed = FunctionReturnType<typeof api.auth.refreshSession>
type Tokens = Extract<Renewed, { readonly kind: "rotated" }>["tokens"]
type Query = FunctionReference<"query">
type Mutation = FunctionReference<"mutation">
type Action = FunctionReference<"action">


/** What the server says about a sign-in that didn't work, in words. */
const signInRefusal = (error: { readonly error: string; readonly retryAfterMs?: number }): Refused => {
  const words = COPY.signIn
  switch (error.error) {
    case "CHALLENGE_EXPIRED": return new Refused({ reason: words.tooSlow })
    case "UNKNOWN_CREDENTIAL": return new Refused({ reason: words.unknownPasskey })
    case "INVALID_EMAIL": return new Refused({ reason: words.badEmail })
    case "RATE_LIMITED": return new Refused({ reason: words.tooMany(Math.max(1, Math.ceil((error.retryAfterMs ?? 0) / 60_000))) })
    case "INVALID_CHALLENGE": case "INCORRECT_CODE": case "MISSING_SECRET": return new Refused({ reason: words.oldLink })
    default:
      Sentry.captureException(new Error(`Sign-in: ${error.error}`))
      return new Refused({ reason: words.wentWrong })
  }
}

/** The person closed the device's own dialog, which needs no message, or the device can't do passkeys. */
const ceremony = async <A>(work: () => Promise<A>): Promise<A> => {
  if (!globalThis.isSecureContext || typeof PublicKeyCredential === "undefined") throw new Refused({ reason: COPY.signIn.noPasskeys })
  try {
    return await work()
  } catch (error) {
    const name = error instanceof Error ? error.name : ""
    throw new Refused({ reason: name === "NotAllowedError" || name === "AbortError" ? COPY.signIn.stopped : COPY.signIn.noPasskeys })
  }
}

/** Longer than renewing a session takes on a bad line. */
const RENEWAL = 10_000
/** How long another tab may be at it before this one does it itself. */
const TURN = 2500
/** What the sign-in library calls the lock its tabs share, and what it keeps in this browser. */
const RENEWING = "__convexAuthRefreshToken_"
const SESSION = "__convexAuthJWT_"
const keptAs = (start: string): { readonly name: string; readonly value: string } | null => {
  try {
    const name = Object.keys(localStorage).find((one) => one.startsWith(start))
    return name === undefined ? null : { name, value: localStorage.getItem(name)! }
  } catch {
    return null
  }
}

/** Waits so long, or until this browser is online again. */
const pause = (time: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      removeEventListener("online", done)
      resolve()
    }
    const timer = setTimeout(done, time)
    addEventListener("online", done)
  })

/**
 * Who is in the way of this tab's own turn, or null when it has it. Which tab this is shows on a lock that only it can have. A phone
 * with sleeping tabs can also have a queue for a lock that nobody holds.
 */
const holderElsewhere = async (): Promise<string | null> => {
  const mine = `pecu.tab.${crypto.randomUUID()}`
  const held = await navigator.locks.request(mine, async () => (await navigator.locks.query()).held ?? [])
  const me = held.find(({ name }) => name === mine)?.clientId
  const holder = held.find(({ name }) => name?.startsWith(RENEWING) === true)?.clientId
  return me === undefined || holder === me ? null : holder ?? "nobody"
}

/** A sign of life from the tab that renews. One that was put to sleep gives none. */
const BEAT = "pecu.renewing"
const alive = () => {
  try {
    const ago = Date.now() - Number(localStorage.getItem(BEAT) ?? 0)
    return ago >= 0 && ago < TURN
  } catch {
    return false
  }
}
/** Does the work, with a sign of life for as long as it lasts. */
const beating = async <A>(work: () => Promise<A>): Promise<A> => {
  const beat = () => {
    try {
      localStorage.setItem(BEAT, String(Date.now()))
    } catch {
      // Then another tab may do the same work once more.
    }
  }
  beat()
  const timer = setInterval(beat, 800)
  try {
    return await work()
  } finally {
    clearInterval(timer)
  }
}

/** When this browser is full, the pictures make room for a new session. Without it the old one would be used twice, and that ends it. */
const makeRoom = ({ accessToken, refreshToken }: { readonly accessToken: string; readonly refreshToken: string }) => {
  try {
    localStorage.setItem("pecu.room", accessToken + refreshToken)
  } catch {
    forgetPictures()
  }
  try {
    localStorage.removeItem("pecu.room")
  } catch {
    // Nothing is kept here at all.
  }
}

export class Backend extends Context.Service<Backend, {
  readonly watch: <Q extends Query>(query: Q, args: FunctionArgs<Q>) => Stream.Stream<FunctionReturnType<Q>>
  readonly onUpdate: <Q extends Query>(query: Q, args: FunctionArgs<Q>, use: (value: FunctionReturnType<Q>) => void) => () => void
  /** Asks one time. Unlike `watch` it says when that failed. */
  readonly once: <Q extends Query>(query: Q, args: FunctionArgs<Q>) => Effect.Effect<FunctionReturnType<Q>, Refused>
  readonly mutate: <M extends Mutation>(mutation: M, args: FunctionArgs<M>) => Effect.Effect<FunctionReturnType<M>, Refused>
  readonly act: <A extends Action>(action: A, args: FunctionArgs<A>) => Effect.Effect<FunctionReturnType<A>, Refused>
  /** For what has nothing to do with an account: it goes straight to the server, whatever the session is waiting for. */
  readonly actAlone: <A extends Action>(action: A, args: FunctionArgs<A>) => Effect.Effect<FunctionReturnType<A>, Refused>
  /** Signs in with this device's passkey, or makes one. The device asks for a face, a finger or a PIN. */
  readonly passkey: (name: string) => Effect.Effect<void, Refused>
  /** Signs in with a passkey from another device: the device lists the ones it can reach. */
  readonly otherPasskey: Effect.Effect<void, Refused>
  readonly sendLink: (email: string) => Effect.Effect<void, Refused>
  /** Finishes a sign-in with the code from the email. */
  readonly openLink: (code: string) => Effect.Effect<void, Refused>
  readonly signOut: Effect.Effect<void>
}>()("pecu/Backend") {
  static readonly layer = Layer.sync(this, () => {
    const url = import.meta.env.VITE_CONVEX_URL as string
    const client = new ConvexClient(url, { initialAuthTokenReuse: true })
    // Refreshing a session happens while the other client waits for it, so it needs its own way to the server.
    // It has an end, because the lock is held until it answers.
    const http = new ConvexHttpClient(url, { fetch: ((to: RequestInfo | URL, options?: RequestInit) => fetch(to, { ...options, signal: AbortSignal.timeout(RENEWAL) })) as typeof fetch })
    const alone = new ConvexHttpClient(url)
    /**
     * Renews a session. A phone may put this tab to sleep before the answer is here, and by the time it wakes another tab can be
     * further: then that session is the one. Going back to the older one would end it for all of them.
     */
    const renew = async (refreshToken: string): Promise<Renewed> => {
      const before = keptAs(RENEWING)
      const sent = before?.value ?? refreshToken
      const answer: Renewed = await beating(() => http.mutation(api.auth.refreshSession, { refreshToken: sent }, { skipQueue: true }))
      if (before !== null) {
        const now = keptAs(RENEWING)
        const session = keptAs(SESSION)
        // Signed out in another tab.
        if (now === null || (now.value !== sent && session === null)) return { kind: "noSession" }
        if (now.value !== sent && session !== null) {
          return { kind: "rotated", tokens: { ...(answer.kind === "rotated" ? answer.tokens : { refreshTokenExpiresAt: Date.now(), userId: "" }), accessToken: session.value, refreshToken: now.value } as Tokens }
        }
      }
      if (answer.kind === "rotated") makeRoom(answer.tokens)
      return answer
    }
    const auth = new AuthClient({
      mode: "spa",
      storage: defaultStorage(),
      storageNamespace: url,
      authApi: {
        refreshSession: (refreshToken) => renew(refreshToken),
        signOut: async (refreshToken) => void await http.mutation(api.auth.signOut, { refreshToken }, { skipQueue: true })
      }
    })
    /**
     * Tabs renew their session one at a time, under a lock. A phone can put a tab to sleep while it has that lock, and more of them
     * while they queue for it, and none of them ever lets go. So this one takes it from them and does the work itself.
     */
    const renewAlone = async (signal: AbortSignal): Promise<string | null> => {
      const session = keptAs(SESSION)?.value
      /** What another tab has renewed in the meantime. */
      const renewed = () => {
        const now = keptAs(SESSION)?.value
        return now === undefined || now === session ? null : now
      }
      let holder: string | null = null
      for (;;) {
        // The same tab still at it after a whole turn, without a sign of life, is a stuck one. Its own turn has an end by itself.
        const before: string | null = holder
        holder = await holderElsewhere()
        if (signal.aborted) return null
        if (holder === null || holder !== before || alive()) {
          await new Promise((resolve) => setTimeout(resolve, TURN))
          continue
        }
        const lock = keptAs(RENEWING)
        if (lock === null) return null
        return renewed() ?? await navigator.locks.request(lock.name, { steal: true }, async () => {
          const already = renewed()
          if (already !== null) return already
          const answer = await renew(keptAs(RENEWING)?.value ?? lock.value)
          if (answer.kind !== "rotated") {
            await auth.signOut()
            return null
          }
          await auth.setSession(answer.tokens)
          return answer.tokens.accessToken
        })
      }
    }
    /** Counts the sessions this tab has had. Work for an older one stops. */
    let sessions = 0
    /** Every question to the server waits for this, so it always ends, whatever the line or another tab does. */
    const accessToken = async (options: { readonly forceRefreshToken: boolean }): Promise<string | null> => {
      if (!options.forceRefreshToken) return auth.fetchAccessToken(options)
      const own = sessions
      for (let tries = 0; own === sessions; tries++) {
        const over = new AbortController()
        try {
          const turn = auth.fetchAccessToken(options)
          // The one that loses may still fail later, when nobody listens.
          turn.catch(() => undefined)
          return await ("locks" in navigator ? Promise.race([turn, renewAlone(over.signal)]) : turn)
        } catch (error) {
          over.abort()
          // This browser allows no locks at all here.
          if (error instanceof DOMException && error.name === "SecurityError") return null
          await pause(Math.min(30_000, 1000 * 2 ** tries) * (0.75 + Math.random() / 2))
        } finally {
          over.abort()
        }
      }
      return null
    }
    const useSession = () => {
      sessions++
      client.setAuth(accessToken)
    }
    /** Whose session it is. A refreshed one is still theirs. */
    const holder = (jwt: string | null): string | null => {
      try {
        return jwt === null ? null : String(JSON.parse(atob(jwt.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/"))).sub)
      } catch {
        return jwt
      }
    }
    let token: string | null = null
    /** The session this browser came with is known. A change after that is someone coming or going. */
    let started = false
    auth.subscribe(() => {
      const next = auth.getSnapshot()
      if (next.isLoading || next.token === token) return
      const changed = holder(next.token) !== holder(token)
      token = next.token
      // Convex refreshes by itself. It only has to hear about someone coming or going.
      if (!changed) return
      if (started) {
        forgetApps()
        forgetAccount()
      }
      // Whoever left has left. Asking for another session here could bring the old one back.
      if (next.token === null) {
        const own = ++sessions
        // Convex pauses its line for a new session and doesn't say that there is none while it does, so it is told once more after.
        client.setAuth(async () => null, () => setTimeout(() => { if (own === sessions) client.client.clearAuth() }))
      } else useSession()
    })
    const known = auth.init().then(() => {
      started = true
      // What the listener above did already isn't done twice. A session can also have lost only its short half.
      if (sessions === 0 && (auth.getSnapshot().isAuthenticated || hasSession())) useSession()
      if (!hasSession()) forgetAccount()
    }, () => void (started = true))

    const begin = async (tokens: Parameters<AuthClient["setSession"]>[0]) => {
      makeRoom(tokens as Tokens)
      // This tells the listener above, which tells Convex, so whatever comes next already comes from the account.
      await auth.setSession(tokens)
      // Only an account made just now takes it. Without it they still have a face, just another one.
      await client.mutation(api.users.bringFace, { face: keptFace() }).catch(() => undefined)
    }
    const finishSignIn = async (options: unknown) => {
      const { id, rawId, response, type } = await ceremony(() => startAuthentication({ optionsJSON: options as never }))
      const { clientDataJSON, authenticatorData, signature, userHandle } = response
      const result = await client.mutation(api.auth.finishSignInWithUsernamePasskey, {
        response: { id, rawId, type, clientExtensionResults: {}, response: { clientDataJSON, authenticatorData, signature, ...(userHandle == null ? {} : { userHandle }) } }
      } as never) as any
      if (result.status !== "complete") throw signInRefusal(result.userError)
      await begin(result.tokens)
    }
    const passkey = async (name: string): Promise<void> => {
      await known
      const username = passkeyName() ?? newPasskeyName(name)
      const start = await client.mutation(api.auth.startSignInWithUsernamePasskey, { username }) as any
      if (!start.success) throw signInRefusal(start.userError)
      if (start.step !== "register") return finishSignIn(start.options)
      const { id, rawId, response, type } = await ceremony(() => startRegistration({ optionsJSON: start.options }))
      const { attestationObject, clientDataJSON, transports } = response
      const result = await client.mutation(api.auth.finishSignUpWithUsernamePasskey, {
        username,
        response: { id, rawId, type, clientExtensionResults: {}, response: { clientDataJSON, attestationObject, ...(transports == null ? {} : { transports }) } }
      } as never) as any
      if (result.status !== "complete") throw signInRefusal(result.userError)
      // Kept only once the passkey exists, so a closed dialog doesn't leave a name nobody can sign in with.
      rememberPasskeyName(username)
      await begin(result.tokens)
    }
    const trying = <A>(work: () => Promise<A>) => Effect.tryPromise({ try: work, catch: refusal })

    const onUpdate = (query: Query, args: any, use: (value: any) => void) =>
      client.onUpdate(query, args, use, () => Sentry.captureException(new Error("Convex: a query failed")))
    return Backend.of({
      onUpdate: onUpdate as never,
      watch: ((query: Query, args: any) =>
        Stream.callback<any>((queue) =>
          Effect.acquireRelease(
            Effect.promise(async () => {
              // Someone who is signed in should never see a page as a stranger first.
              await known
              return onUpdate(query, args, (value) => Queue.offerUnsafe(queue, value))
            }),
            (stop) => Effect.sync(() => stop())
          )
        )) as never,
      once: ((query: Query, args: any) => trying(() => known.then(() => client.query(query, args)))) as never,
      mutate: ((mutation: Mutation, args: any) => trying(() => known.then(() => client.mutation(mutation, args)))) as never,
      act: ((action: Action, args: any) => trying(() => known.then(() => client.action(action, args)))) as never,
      actAlone: ((action: Action, args: any) => trying(() => alone.action(action, args))) as never,
      passkey: (name) => trying(() => passkey(name)),
      otherPasskey: trying(async () => {
        await known
        const { options } = await client.mutation(api.auth.startAutofillSignInWithUsernamePasskey, {}) as any
        await finishSignIn(options)
      }),
      sendLink: (email) => trying(async () => {
        const result = await client.mutation(api.auth.sendEmailMagicLink, { email }) as any
        if (!result.success) throw signInRefusal(result.userError)
        keepLinkSecret(result.browserSecret)
      }),
      openLink: (code) => trying(async () => {
        await known
        const browserSecret = linkSecret()
        if (browserSecret === null) throw signInRefusal({ error: "MISSING_SECRET" })
        const result = await client.mutation(api.auth.signInWithEmailMagicLink, { emailCode: code, browserSecret }) as any
        if (result.status !== "complete") throw signInRefusal(result.userError)
        await begin(result.tokens)
        keepLinkSecret(null)
      }),
      signOut: Effect.promise(() => auth.signOut().catch(() => undefined))
    })
  })
}
