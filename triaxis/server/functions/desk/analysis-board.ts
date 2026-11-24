import { getAnalyst } from '../../auth/auth';
import { requireStaff, staffOf } from '../../auth/guards';
import { define } from '../../define';
import { listAnalysisDrafts, listAuthors, listPublishedAnalyses } from '../../desk/analyses';
import { analystDraftsKey, deskAnalysesKey } from '../../desk/live';

export const middleware = [requireStaff];

export const watchDeskAnalyses = define.function({
  async get({ request }) {
    const staff = await getAnalyst(request);
    return staff ? { analyses: listPublishedAnalyses(), authors: listAuthors(staff) } : null;
  },
  live: () => deskAnalysesKey,
});

export const watchMyDrafts = define.function({
  async get({ request }) {
    const staff = await getAnalyst(request);
    return staff ? listAnalysisDrafts(staff.id) : null;
  },
  live: ({ state }) => analystDraftsKey(staffOf(state).id),
});
