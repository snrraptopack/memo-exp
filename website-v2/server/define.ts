import { createDefine } from '@auwla/server';

type RequestState = Record<string, never>;

type Platform = {
  env: Env;
  executionCtx: ExecutionContext;
};

export const define = createDefine<RequestState, Platform>();
