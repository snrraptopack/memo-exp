/**
 * The body a server function passes to `error()` reaches `form.errors` typed (FINALIZE N2). The
 * facade below is declared the way `#server-functions` declares one a form can submit to
 * (`compiler/src/server/generate.ts`, `serverFunctionDeclarations`). Checked by `bun check`.
 */
import { error, type ErrorResponse, type Jsonified } from '../src/index';
import { $forms, type ServerFunctionErrors } from '@auwla/data';
import type { NativeFormAction } from '@auwla/runtime';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
function expectType<T extends true>(_value?: T): void {}

type __awErrorData<T> = T extends ErrorResponse<infer E> ? Jsonified<E> : never;

async function signUp(email: string) {
  if (email === 'taken@example.com') {
    return error({ message: 'That email is taken', invalidFields: ['email'] }, { status: 409 });
  }
  if (email === '') return error({ message: 'Enter an email', at: new Date() }, { status: 400 });
  return { id: 'u1' };
}

declare const signUpFacade: NativeFormAction
  & ((email: string) => Promise<{ id: string }>)
  & ServerFunctionErrors<__awErrorData<Awaited<ReturnType<typeof signUp>>>>;

const form = $forms(signUpFacade);
const first = form.errors[0];
if (first?.kind === 'submit' && first.data !== undefined) {
  // Every body the function can fail with, as JSON brings it: the `Date` is a string.
  expectType<Equal<typeof first.data,
    | { message: string; invalidFields: string[] }
    | { message: string; at: string }>>();
  if ('invalidFields' in first.data) {
    const fields: string[] = first.data.invalidFields;
    void fields;
  }
  // @ts-expect-error a field no `error()` body has
  void first.data.nope;
}

// A function that never calls `error()`: there is no body to read.
async function save(text: string) {
  return { saved: text };
}
declare const saveFacade: NativeFormAction
  & ((text: string) => Promise<{ saved: string }>)
  & ServerFunctionErrors<__awErrorData<Awaited<ReturnType<typeof save>>>>;
const saved = $forms(saveFacade).errors[0];
if (saved?.kind === 'submit') expectType<Equal<typeof saved.data, undefined>>();

// A plain function, not from `#server-functions`, keeps the untyped body.
declare const plain: NativeFormAction & ((fields: FormData) => Promise<number>);
const other = $forms(plain).errors[0];
if (other?.kind === 'submit') expectType<Equal<typeof other.data, unknown>>();
