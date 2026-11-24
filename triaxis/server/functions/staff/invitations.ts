import { memberOf, requireAdmin, requireMember, requireStaff, sameSite, staffOf } from '../../auth/guards';
import { define } from '../../define';
import { analystRosterKey } from '../../staff/analysts';
import { acceptInvitation, inviteAnalyst } from '../../staff/invitations/invitations';

export const createAnalystInvitation = define.function({
  middleware: [sameSite, requireStaff, requireAdmin],
  async post({ request, state }, email: string) {
    return await inviteAnalyst(request, email, staffOf(state));
  },
});

export const acceptAnalystInvitation = define.function({
  middleware: [sameSite, requireMember],
  async post({ state }, token: string) {
    return acceptInvitation(token, memberOf(state).id);
  },
  updates: () => analystRosterKey,
});
