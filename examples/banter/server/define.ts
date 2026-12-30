import { createDefine } from '@auwla/server';

type RequestState = Record<string, never>;

/** What the Worker was called with. `Env` is the bindings in wrangler.jsonc, from `bun run cf-typegen`. */
type Platform = {
  env: Env;
  executionCtx: ExecutionContext;
};

/** Creates the app's server functions, services and middleware. */
export const define = createDefine<RequestState, Platform>();
