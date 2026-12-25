import { setupEmailMagicLink } from "@convex-dev/auth/methods/email-magic-link/server"
import { setupUsernamePasskey } from "@convex-dev/auth/methods/username-passkey/server"
import { setupConvexAuth } from "@convex-dev/auth/server"
import { makeFunctionReference } from "convex/server"
import { components, internal } from "./_generated/api"

// Set on each deployment: the address people open, and its domain, which passkeys belong to for good.
const SITE = process.env.SITE_URL ?? "http://localhost:5180"
const DOMAIN = process.env.PASSKEY_DOMAIN ?? new URL(SITE).hostname

// Every open tab renews its session this often. At the usual minute, a phone that puts tabs to sleep catches one in the middle of it
// all the time.
const auth = setupConvexAuth({ component: components.auth, accessTokenTtlSeconds: 15 * 60 })
export const { signOut, refreshSession, isAuthenticated } = auth

export const {
  startSignInWithUsernamePasskey,
  startAutofillSignInWithUsernamePasskey,
  finishSignUpWithUsernamePasskey,
  finishSignInWithUsernamePasskey
} = setupUsernamePasskey(auth, {
  component: components.authPasskey,
  usernameComponent: components.authUsername,
  rpId: DOMAIN,
  origin: SITE
}).attachUserCallbacks({ createUser: internal.users.createUser })

export const { sendEmailMagicLink, signInWithEmailMagicLink } = setupEmailMagicLink(auth, {
  component: components.authEmail,
  // Our own sender takes the place of the Resend component: same call, sent from pecu.app through Cloudflare.
  emailSender: { kind: "resend", sendEmail: makeFunctionReference("mail:queue") as never, apiKey: "unused", from: "Pecu <hello@pecu.app>" },
  url: `${SITE}/in`
}).attachUserCallbacks({ createUser: internal.users.createUser })
