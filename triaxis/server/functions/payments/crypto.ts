import type { StandardSchemaV1 } from '@auwla/data';
import { memberOf, requireMember } from '#server/auth/guards';
import { define } from '#server/define';
import { getMember } from '#server/members/access';
import { invoiceKey, openHostedCheckout, readHostedCheckout } from '#server/payments/crypto/hosted';
import { memberBillingKey } from '#server/payments/live';

export const middleware = [requireMember];

const checkoutInput: StandardSchemaV1<{ plan: string; axis?: string }, { plan: string; axis: string }> = {
  '~standard': {
    version: 1,
    vendor: 'triaxis',
    validate(fields) {
      if (typeof fields === 'object' && fields !== null && 'plan' in fields && typeof fields.plan === 'string') {
        const axis = 'axis' in fields ? fields.axis : '';
        if (typeof axis === 'string') return { value: { plan: fields.plan, axis } };
      }
      return { issues: [{ path: ['plan'], message: 'Choose a plan and an axis.' }] };
    },
  },
};

export const watchCryptoCheckout = define.function({
  async get({ request, services }, id: string) {
    const signedIn = await getMember(request);
    return signedIn ? readHostedCheckout(services.desk, signedIn.member.id, id) : null;
  },
  live: ({ state }, id) => invoiceKey(memberOf(state).id, id),
});

export const createCryptoCheckout = define.function({
  input: checkoutInput,
  async post({ services, state }, { plan, axis }) {
    const result = await openHostedCheckout(services.desk, services.cryptoCheckout, memberOf(state), plan, axis);
    if (result instanceof Response) return result;

    return new Response(null, {
      status: 303,
      headers: { location: `/subscribe/crypto/${result.id}` },
    });
  },
  updates: ({ state }) => memberBillingKey(memberOf(state).id),
});
