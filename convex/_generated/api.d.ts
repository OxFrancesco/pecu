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
import type * as build from "../build.js";
import type * as http from "../http.js";
import type * as lib from "../lib.js";
import type * as limits from "../limits.js";
import type * as model from "../model.js";
import type * as photon from "../photon.js";
import type * as report from "../report.js";
import type * as room from "../room.js";
import type * as testing from "../testing.js";
import type * as texting from "../texting.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  apps: typeof apps;
  build: typeof build;
  http: typeof http;
  lib: typeof lib;
  limits: typeof limits;
  model: typeof model;
  photon: typeof photon;
  report: typeof report;
  room: typeof room;
  testing: typeof testing;
  texting: typeof texting;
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
};
