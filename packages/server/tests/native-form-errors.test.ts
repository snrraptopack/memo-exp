/**
 * A form sent without JavaScript and refused with `error(data, { status })` renders with the same
 * error the browser would have had: its message, status and body (FINALIZE N2).
 */
import { describe, expect, it } from 'bun:test';
import { formActionField, formInstanceField } from '@auwla/runtime';
import { submitNativeForm } from '../src/native-forms';

/** URL-encoded, as a browser posts a plain form: another test file may replace `FormData`. */
function posted(): Request {
  const fields = new URLSearchParams({
    [formActionField]: '/_fn/accounts/signUp',
    [formInstanceField]: '0',
    email: 'taken@example.com',
  });
  return new Request('https://app.test/sign-up', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: fields.toString(),
  });
}

describe('a native form refused with error()', () => {
  it('renders the error with its body and status', async () => {
    const outcome = await submitNativeForm(posted(), new Set(['/_fn/accounts/signUp']), async () =>
      Response.json({ message: 'That email is taken', invalidFields: ['email'] }, { status: 409 }));
    expect(outcome).not.toBeInstanceOf(Response);
    const render = outcome as Exclude<typeof outcome, Response | undefined>;
    expect(render.status).toBe(409);
    expect(render.state.errors).toEqual([{
      kind: 'submit', message: 'That email is taken', status: 409,
      data: { message: 'That email is taken', invalidFields: ['email'] },
    }]);
  });
});
