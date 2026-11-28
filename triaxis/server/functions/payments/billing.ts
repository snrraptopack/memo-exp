import { memberOf, requireMember } from '../../auth/guards';
import { define } from '../../define';
import { nextAccessCheck } from '../../members/feed';
import { readBilling } from '../../payments/billing';
import { memberBillingKey } from '../../payments/live';

export const middleware = [requireMember];

export const watchMemberBilling = define.function({
  async get({ request, services }) {
    return await readBilling(request, services.desk);
  },
  live: ({ state }) => memberBillingKey(memberOf(state).id),
  refresh: billing => billing ? nextAccessCheck(billing.access) : false,
});
