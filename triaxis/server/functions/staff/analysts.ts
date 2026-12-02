import { getAnalyst } from '#server/auth/auth';
import { requireAdmin, requireStaff, staffOf } from '#server/auth/guards';
import { define } from '#server/define';
import { analystDraftsKey, deskAnalysesKey } from '#server/desk/live';
import { updateMemberAccess } from '#server/members/live';
import { analystRosterKey, listAnalysts, revokeAnalystRole } from '#server/staff/analysts';

export const middleware = [requireStaff, requireAdmin];

export const watchAnalysts = define.function({
  async get({ request }) {
    const staff = await getAnalyst(request);
    return staff?.role === 'admin' ? listAnalysts() : null;
  },
  live: () => analystRosterKey,
});

export const revokeAnalyst = define.function({
  async post({ state }, accountId: string) {
    const revoked = revokeAnalystRole(staffOf(state), accountId);
    
    if (!(revoked instanceof Response)) {
      define.invalidate(deskAnalysesKey);
      define.invalidate(analystDraftsKey(accountId));
      updateMemberAccess(accountId);
    }
    return revoked;
  },
  updates: () => analystRosterKey,
});
