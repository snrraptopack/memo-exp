import { memberOf, requireMember } from '../../auth/guards';
import { define } from '../../define';
import { nextAccessCheck, readBilling, readFeed } from '../../members/feed';
import { memberBillingKey, memberFeedKey } from '../../members/live';

export const middleware = [requireMember];

export const watchMemberFeed = define.function({
  async get({ request }) {
    return await readFeed(request);
  },
  live: ({ state }) => memberFeedKey(memberOf(state).id),
  refresh: billing => billing ? nextAccessCheck(billing.access) : false,
});

export const watchMemberBilling = define.function({
  async get({ request }) {
    return await readBilling(request);
  },
  live: ({ state }) => memberBillingKey(memberOf(state).id),
  refresh: billing => billing ? nextAccessCheck(billing.access) : false,
});
