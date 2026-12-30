import { createDefine } from '@auwla/server';

type RequestState = {
  /** Set by `readSession` when the request carries a valid session cookie. */
  session?: {
    id: string;
    userId: string;
  };
};

/** What the Worker was called with. `Env` is generated from cloudflare.config.ts. */
type Platform = {
  env: Env;
  executionCtx: ExecutionContext;
};

/** Creates this app's server functions, services and middleware. */
export const define = createDefine<RequestState, Platform>();
