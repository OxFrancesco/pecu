/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as apps from "../apps.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as build from "../build.js";
import type * as composio from "../composio.js";
import type * as connections from "../connections.js";
import type * as credits from "../credits.js";
import type * as demo from "../demo.js";
import type * as dictation from "../dictation.js";
import type * as doing from "../doing.js";
import type * as http from "../http.js";
import type * as lib from "../lib.js";
import type * as limits from "../limits.js";
import type * as links from "../links.js";
import type * as loop from "../loop.js";
import type * as mail from "../mail.js";
import type * as model from "../model.js";
import type * as naming from "../naming.js";
import type * as photon from "../photon.js";
import type * as photos from "../photos.js";
import type * as playtest from "../playtest.js";
import type * as preview from "../preview.js";
import type * as reminders from "../reminders.js";
import type * as report from "../report.js";
import type * as room from "../room.js";
import type * as sheets from "../sheets.js";
import type * as templates from "../templates.js";
import type * as testing from "../testing.js";
import type * as texting from "../texting.js";
import type * as users from "../users.js";
import type * as whatsapp from "../whatsapp.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  apps: typeof apps;
  auth: typeof auth;
  billing: typeof billing;
  build: typeof build;
  composio: typeof composio;
  connections: typeof connections;
  credits: typeof credits;
  demo: typeof demo;
  dictation: typeof dictation;
  doing: typeof doing;
  http: typeof http;
  lib: typeof lib;
  limits: typeof limits;
  links: typeof links;
  loop: typeof loop;
  mail: typeof mail;
  model: typeof model;
  naming: typeof naming;
  photon: typeof photon;
  photos: typeof photos;
  playtest: typeof playtest;
  preview: typeof preview;
  reminders: typeof reminders;
  report: typeof report;
  room: typeof room;
  sheets: typeof sheets;
  templates: typeof templates;
  testing: typeof testing;
  texting: typeof texting;
  users: typeof users;
  whatsapp: typeof whatsapp;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  staticHosting: import("@convex-dev/static-hosting/_generated/component.js").ComponentApi<"staticHosting">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  photon: import("@photon-ai/convex/_generated/component.js").ComponentApi<"photon">;
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPasskey: import("@convex-dev/auth/components/passkey/_generated/component.js").ComponentApi<"authPasskey">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  authEmail: import("@convex-dev/auth/components/email/_generated/component.js").ComponentApi<"authEmail">;
};
