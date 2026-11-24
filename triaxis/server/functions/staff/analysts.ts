import { getAnalyst } from '../../auth/auth';
import { requireAdmin, requireStaff, sameSite, staffOf } from '../../auth/guards';
import { define } from '../../define';
import { analystDraftsKey, deskAnalysesKey } from '../../desk/live';
import { updateMemberAccess } from '../../members/live';
import { analystRosterKey, listAnalysts, revokeAnalystRole } from '../../staff/analysts';

export const middleware = [requireStaff, requireAdmin];

export const watchAnalysts = define.function({
  async get({ request }) {
    const staff = await getAnalyst(request);
    return staff?.role === 'admin' ? listAnalysts() : null;
  },
  live: () => analystRosterKey,
});

export const revokeAnalyst = define.function({
  middleware: [sameSite],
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
