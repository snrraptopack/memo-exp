/** Request-local state for an HTML submission and its hydration handoff. */
import { formActionField, formInstanceField } from '@memoized-dom/runtime';
import type { FormError } from './forms';
import type { StandardSchemaIssue } from './types';

export interface ServerFormState {
  readonly path: string;
  readonly instance: number;
  readonly errors: readonly FormError[];
  readonly hasResult: boolean;
  readonly result?: unknown;
  readonly values?: Readonly<Record<string, string>>;
}

interface ServerFormRuntimeState {
  readonly counts: Map<string, number>;
  state?: ServerFormState;
  fields?: FormData;
}

const runtimes = new WeakMap<object, ServerFormRuntimeState>();

function runtimeState(runtime: object): ServerFormRuntimeState {
  let state = runtimes.get(runtime);
  if (state === undefined) {
    state = { counts: new Map() };
    runtimes.set(runtime, state);
  }
  return state;
}

export function restoreServerForm(runtime: object, state: ServerFormState, fields?: FormData): void {
  const target = runtimeState(runtime);
  target.state = state;
  target.fields = fields;
}

export function serializeServerForm(runtime: object): ServerFormState | undefined {
  const entry = runtimes.get(runtime);
  // Only matched forms have filtered the input through their authored allowlist.
  return entry?.fields === undefined ? entry?.state : undefined;
}

/** The fields the author wrote, without the two that name the form to the server. */
export function authoredFields(fields: FormData): FormData {
  const authored = new FormData();
  for (const [name, value] of fields) {
    if (name !== formActionField && name !== formInstanceField) authored.append(name, value);
  }
  return authored;
}

export function formTextValues(fields: FormData, selected?: Record<string, string>): Readonly<Record<string, string>> {
  const values: Record<string, string> = Object.create(null);
  for (const [name, value] of authoredFields(fields)) {
    if (typeof value !== 'string' || Object.hasOwn(values, name)) continue;
    if (selected === undefined) {
      values[name] = value;
      continue;
    }
    // Transfer the fields the component reads during SSR, rather than putting
    // the entire submitted body in the hydration payload.
    Object.defineProperty(values, name, {
      enumerable: true,
      get() {
        selected[name] = value;
        return value;
      },
    });
  }
  return Object.freeze(values);
}

/** A form of the server function `path`: the `instance`th made, and what its native submission left, if any. */
export interface AllocatedForm {
  readonly path: string;
  readonly instance: number;
  readonly state?: ServerFormState;
  readonly values?: Readonly<Record<string, string>>;
}

export function allocateServerForm(runtime: object, path: string): AllocatedForm {
  const entry = runtimeState(runtime);
  const instance = entry.counts.get(path) ?? 0;
  entry.counts.set(path, instance + 1);
  const state = entry.state;
  if (state?.path !== path || state.instance !== instance) return { path, instance };

  if (entry.fields !== undefined) {
    const selected: Record<string, string> = Object.create(null);
    const values = formTextValues(entry.fields, selected);
    entry.state = { ...state, values: selected };
    entry.fields = undefined;
    return { path, instance, state, values };
  }
  const values = Object.freeze(Object.assign(Object.create(null), state.values));
  return { path, instance, state, values };
}

export function formIssueErrors(data: unknown): readonly FormError[] | undefined {
  if (typeof data !== 'object' || data === null || !('error' in data) ||
    data.error !== 'invalid_server_function_input' || !('issues' in data) ||
    !Array.isArray(data.issues)) return undefined;
  const issues = data.issues.filter((issue): issue is StandardSchemaIssue =>
    typeof issue === 'object' && issue !== null && typeof issue.message === 'string');
  return issues.map(issue => ({
    kind: 'parse',
    message: issue.message,
    path: Array.isArray(issue.path)
      ? issue.path.map(segment => typeof segment === 'object' && segment !== null ? segment.key : segment)
      : undefined,
  }));
}

export function followServerFormRedirect(data: unknown): boolean {
  if (typeof location === 'undefined' || typeof data !== 'object' || data === null ||
    !('error' in data) || data.error !== 'server_form_redirect' ||
    !('location' in data) || typeof data.location !== 'string') return false;
  // Absolute, as the server resolved it (`native-forms.ts`). Never a `javascript:` URL.
  if (!/^https?:\/\//i.test(data.location)) return false;
  location.assign(data.location);
  return true;
}
