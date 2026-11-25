/**
 * What a value given to a form's `action` stands for. Kept apart from writing the form
 * (`server-form-action.ts`): every mutation's client function registers here, while only code
 * with a dynamic `action` on a form carries the rest.
 */
declare const formActionBrand: unique symbol;

/** A server function, or a `$forms` form of one, which HTML can submit to. */
export interface NativeFormAction {
  readonly [formActionBrand]: true;
}

export const formActionField = '__mmd_form_action';
export const formInstanceField = '__mmd_form_instance';

export interface FormTarget {
  /** The server function's endpoint, named by the form's hidden field. */
  readonly path: string;
  /** Which form of that function, in creation order: where the server shows its result again. */
  readonly instance?: number;
  /** Submits in place, for a `$forms` form. A bare server function's form navigates. */
  readonly submit?: (event: SubmitEvent) => void;
  /** Calls the server function with submitted fields, for `$forms` to make a form of it. */
  readonly send?: (fields: FormData) => unknown;
  /** The data runtime a new form belongs to. */
  readonly owner?: () => object;
}

const targets = new WeakMap<object, FormTarget>();

export function registerNativeFormAction<T extends object>(value: T, target: FormTarget): T & NativeFormAction {
  targets.set(value, target);
  return value as T & NativeFormAction;
}

export function nativeFormTarget(value: unknown): FormTarget | undefined {
  return (typeof value === 'function' || typeof value === 'object' && value !== null)
    ? targets.get(value)
    : undefined;
}

/** A spread onto a literal `<form>` installs `server-form-action.ts` here (`formTag`). */
export const formActionHook: { set?: (element: Element, value: unknown) => boolean } = {};
