import { getAnalyst } from '#server/auth/auth';
import { staffOf } from '#server/auth/guards';
import { define } from '#server/define';
import { listAnalysisDrafts, listAuthors, listPublishedAnalyses } from '#server/desk/analyses';
import { analystDraftsKey, deskAnalysesKey } from '#server/desk/live';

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
