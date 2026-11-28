/**
 * A server function's `error(data, { status })` reaches `form.errors` with its body and status
 * (FINALIZE N2), so a form can show which fields were refused.
 */
import { waitFor } from '../../../test-support/helpers';
import { describe, expect, it } from 'bun:test';
import { $forms, RequestError } from '../src';

describe('a submit refused with error()', () => {
  it('carries the body and the status', async () => {
    const refused = new RequestError('That email is taken', {
      kind: 'http', status: 409, data: { message: 'That email is taken', invalidFields: ['email'] },
    });
    const form = $forms((_fields: FormData) => Promise.reject(refused));
    form.submit(new FormData());
    await waitFor(() => expect(form.errors).toHaveLength(1));
    expect(form.errors[0]).toMatchObject({
      kind: 'submit', message: 'That email is taken', status: 409,
      data: { message: 'That email is taken', invalidFields: ['email'] },
    });
  });

  it('has no body for a failure that was not an answer', async () => {
    const form = $forms((_fields: FormData) => Promise.reject(new TypeError('Failed to fetch')));
    form.submit(new FormData());
    await waitFor(() => expect(form.errors).toHaveLength(1));
    expect(form.errors[0]).toMatchObject({ kind: 'submit', message: 'Failed to fetch' });
    expect(form.errors[0]).not.toHaveProperty('data');
    expect(form.errors[0]).not.toHaveProperty('status');
  });
});
