/**
 * Minimal per-runtime storage for restored HTML form submission state.
 *
 * Kept separate from `server-form-state.ts` so `restoration.ts` and `serialization.ts`
 * do not pull in form field filtering or `@auwla/runtime` native form action helpers
 * when an app uses no `$forms`.
 */
import type { FormError } from './forms';

export interface ServerFormState {
  readonly path: string;
  readonly instance: number;
  readonly errors: readonly FormError[];
  readonly hasResult: boolean;
  readonly result?: unknown;
  readonly values?: Readonly<Record<string, string>>;
}

export interface ServerFormRuntimeState {
  readonly counts: Map<string, number>;
  state?: ServerFormState;
  fields?: FormData;
}

const runtimes = new WeakMap<object, ServerFormRuntimeState>();

export function serverFormRuntimeState(runtime: object): ServerFormRuntimeState {
  let state = runtimes.get(runtime);
  if (state === undefined) {
    state = { counts: new Map() };
    runtimes.set(runtime, state);
  }
  return state;
}

export function restoreServerForm(runtime: object, state: ServerFormState, fields?: FormData): void {
  const target = serverFormRuntimeState(runtime);
  target.state = state;
  target.fields = fields;
}

export function serializeServerForm(runtime: object): ServerFormState | undefined {
  const entry = runtimes.get(runtime);
  // Only matched forms have filtered the input through their authored allowlist.
  return entry?.fields === undefined ? entry?.state : undefined;
}
