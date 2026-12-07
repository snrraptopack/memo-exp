import { createDefine } from '@auwla/server';

type RequestState = Record<string, never>;

/** What the Worker was called with. `Env` is generated from cloudflare.config.ts. */
type Platform = {
  env: Env;
  executionCtx: ExecutionContext;
};

/** Creates this app's server functions and middleware. */
export const define = createDefine<RequestState, Platform>();
