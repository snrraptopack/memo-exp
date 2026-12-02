import { memberOf, requireMember } from '#server/auth/guards';
import { define } from '#server/define';
import { nextAccessCheck, readFeed } from '#server/members/feed';
import { memberFeedKey } from '#server/members/live';

export const middleware = [requireMember];

export const watchMemberFeed = define.function({
  async get({ request }) {
    return await readFeed(request);
  },
  live: ({ state }) => memberFeedKey(memberOf(state).id),
  refresh: billing => billing ? nextAccessCheck(billing.access) : false,
});
