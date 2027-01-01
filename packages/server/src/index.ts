/**
 * @auwla/server — production server rendering.
 *
 * Request isolation model:
 * - kernel state, cleanup, access tables, and prop boxes are isolated per
 *   call through a fresh ApplicationRuntime;
 * - compiled and runtime-owned DOM creation both route through that runtime's
 *   `RenderEnvironment.document`; rendering never swaps process globals, so
 *   concurrent request documents cannot contaminate one another;
 * - module-level authored state becomes request-safe as the compiler
 *   keeps it per application (`wiki/compiler/server.md`, "Request isolation").
 *
 * Every renderer runs through one `RenderSession` (session.ts), which owns
 * the request runtimes, cancellation, settlement, and exactly-once disposal.
 * Output is produced by the string tier; the LinkeDOM correctness oracle
 * lives on the separate `@auwla/server/dom` entry.
 *
 * Effects and refs do not run during server rendering.
 */

import type {
  RoutedServerContext,
  SerializedRoutedPreparationState,
} from '@auwla/router/internal';
import type { SerializedDataState } from '@auwla/data';
import type { ServerHeadTag } from '@auwla/runtime/server';
import type { RenderSettlement } from './session';

export { serverRootId, type ServerComponent } from './root-id';
export { integrateApplication, type ServerIntegration } from './integration';
import type { TextRoot } from './page-definition';
export type { RenderSettlement } from './session';

export interface RenderPayload {
  version: 1;
  /** This document can deliver late region/data chunks. */
  streaming?: true;
  state?: SerializedDataState;
  routed?: SerializedRoutedPreparationState;
}

export interface RenderResult {
  html: string;
  payload: RenderPayload;
  scriptTag: string;
  /** Whether request data settled completely or the settle budget elapsed. */
  settlement: RenderSettlement;
  /** Route components the page shows that a browser loads with their route (`RenderSession.routeComponents`). */
  routeComponents: readonly string[];
  /** The tags the page's `<head>` blocks put in the document head (`RenderSession.pageHead`). */
  head: readonly ServerHeadTag[];
  /**
   * The status a `$routed` asked for by returning an error response, `error(…, { status: 404 })`.
   * The page shows what matches without its route instead, such as a catch-all `route="/*"`.
   */
  status?: number;
}

export interface RenderOptions {
  /** Internal state for redisplaying a submitted native form in its document. */
  nativeForm?: {
    readonly state: import('@auwla/data/internal').ServerFormState;
    readonly fields: FormData;
  };
  /** Host-selected matching compiler contract; omit for ordinary SSR/hydration. */
  initialKey?: string;
  /**
   * Settle mode (RFC §16.5):
   * - 'shell' (default): serialize immediately, emitting pending arms and
   *   bundling the state envelope.
   * - 'resolve': await in-flight data resources, flush entity updates, and
   *   serialize the fully resolved UI.
   * - 'stream': send the shell immediately, then each pending region as its
   *   data settles, in completion order. Needs `markers` and a streaming
   *   renderer; other renderers settle it like 'resolve'.
   */
  mode?: 'shell' | 'resolve' | 'stream';
  /** Soft settle budget in ms for 'resolve' and 'stream' modes (default 5000ms). */
  timeout?: number;
  /** CSP nonce for the inline scripts that patch streamed regions into place, and server pages' styles. */
  nonce?: string;
  /**
   * Hard budget in milliseconds for the whole render, route preparation
   * included. Unlike the soft `timeout` settle budget (which serializes
   * pending UI), exceeding it rejects the render with a `TimeoutError`.
   */
  deadline?: number;
  /** Abort the render and all request-owned preparation and data work. */
  signal?: AbortSignal;
  /**
   * Request URL. Installed as a request-local memory-history route runtime,
   * so compiled route regions and `route.*` reads resolve against this URL
   * during the render.
   */
  url?: string;
  /**
   * The path the application is served below (`/app`, or `/`), which `url`'s routes are read
   * below. The render matches them with the route table compiled for that base, and with none
   * when no table was. `serve()` gives its application's, so another application in the process
   * cannot change either. Omitted: the latest compiled table, with the base it declares.
   */
  basePath?: string;
  /**
   * Fetch implementation backing the request-local data runtime (`$fetch`).
   * Defaults to globalThis.fetch; inject a deterministic
   * implementation for tests.
   */
  fetch?: typeof globalThis.fetch;
  /** Request-owned capabilities supplied by the full-stack application. */
  routedContext?: RoutedServerContext;
  /**
   * Serialize hydration markers (application root, conditional and list
   * regions, rows) into the output HTML. Client adoption matches against
   * these boundaries, so SSR for hydration requires `true`; `false` yields
   * clean HTML for hosts that never hydrate.
   */
  markers?: boolean;
  /**
   * @internal Write the page as text (`runtime/src/text-view.ts`). A renderer that gives a page
   * whole sets it itself; `renderToString`, which a build runs to see what a page attaches, only
   * when it is asked. A server page gives the component and props its own root stands for.
   */
  text?: boolean | TextRoot;
}

export { escapeJsonForScriptTag } from './json-script';
export { createPayloadScriptTag, render, renderToString } from './render';

export { renderToReadableStream } from './stream';
export { json, type Jsonified, type JsonResponse } from './json';
export { error, type ErrorResponse } from './error';
export type { BodySize } from './request-body';
export { errorReference } from './handler-results';
export { page } from './page-definition';
export { getCookie, setCookie, deleteCookie, type CookieOptions } from './cookies';
export { after } from './application-handler';
export { memoryBus, pgBus, postgresBus, redisBus, type LiveBus } from './live-bus';
export type { AfterWork } from './after';
export type { TraceEvent, TraceHook, TraceKind } from './trace';
export {
  createDefine,
  type DefinedServerFunction,
  type DefinedServerSocket,
  type DefinitionPlatform,
  type DefinitionState,
  type ServerDefinition,
  type LiveRefresh,
  type ServerFunctionArguments,
  type ServerFunctionDescriptor,
  type ServerFunctionInputDescriptor,
  type ServerFunctionMethod,
  type ServerFunctionResult,
  type ServiceDefinition,
  type ServiceDescriptor,
  type ServiceValue,
} from './define';
export {
  replyToSocket,
  type ServerSocketEvent,
  type ServerSocketInitial,
  type ServerSocketInput,
  type ServerSocketResult,
  type ServerSocketSession,
  type SocketReply,
} from './websocket/definition';
export {
  composeDocumentStream,
  loadDocumentTemplate,
  splitDocumentTemplate,
  SSR_OUTLET,
  type DocumentTemplate,
} from './document';
export {
  serve,
  type LiveScalingOptions,
  type RenderPolicy,
  type RenderReport,
  type ServeOptions,
  type ServerApplication,
  type ServerRouteContext,
  type ServerRouteHandler,
  type ServerRouteParams,
} from './serve';
export type {
  RegisteredServerState,
  RegisteredServerPlatform,
  RegisteredServerServices,
  ServerContext,
  ServerHandler,
  ServerHandlerResult,
  ServerMiddleware,
  ServerRoute,
  ServerTypeRegistry,
} from './http-router';
