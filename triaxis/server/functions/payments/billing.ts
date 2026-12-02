import { memberOf, requireMember } from '#server/auth/guards';
import { define } from '#server/define';
import { nextAccessCheck } from '#server/members/feed';
import { readBilling } from '#server/payments/billing';
import { memberBillingKey } from '#server/payments/live';

export const middleware = [requireMember];

export const watchMemberBilling = define.function({
  async get({ request, services }) {
    return await readBilling(request, services.desk);
  },
  live: ({ state }) => memberBillingKey(memberOf(state).id),
  refresh: billing => billing ? nextAccessCheck(billing.access) : false,
});
