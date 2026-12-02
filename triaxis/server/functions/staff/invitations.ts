import { memberOf, requireAdmin, requireMember, requireStaff, staffOf } from '../../auth/guards';
import { define } from '#server/define';
import { deskAnalysesKey } from '#server/desk/live';
import { updateMemberAccess } from '#server/members/live';
import { analystRosterKey } from '#server/staff/analysts';
import { acceptInvitation, inviteAnalyst } from '#server/staff/invitations/invitations';

export const createAnalystInvitation = define.function({
  middleware: [requireStaff, requireAdmin],
  async post({ request, state }, email: string) {
    return await inviteAnalyst(request, email, staffOf(state));
  },
});

export const acceptAnalystInvitation = define.function({
  middleware: [requireMember],

  async post({ state }, token: string) {
    const memberId = memberOf(state).id;

    const result = acceptInvitation(token, memberId);
    
    if (!(result instanceof Response)) {
      updateMemberAccess(memberId);
      define.invalidate(deskAnalysesKey);
    }
    return result;
  },
  updates: () => analystRosterKey,
});
