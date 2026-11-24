import { memberOf, requireMember } from '../../auth/guards';
import { define } from '../../define';
import { nextAccessCheck, readFeed } from '../../members/feed';
import { memberFeedKey } from '../../members/live';

export const middleware = [requireMember];

export const watchMemberFeed = define.function({
  async get({ request }) {
    return await readFeed(request);
  },
  live: ({ state }) => memberFeedKey(memberOf(state).id),
  refresh: billing => billing ? nextAccessCheck(billing.access) : false,
});
