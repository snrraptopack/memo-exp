import { getAnalyst } from '../../auth/auth';
import { requireStaff } from '../../auth/guards';
import { define } from '../../define';
import { listAnalyses, listAuthors } from '../../desk/analyses';
import { deskAnalysesKey } from '../../members/live';

export const middleware = [requireStaff];

export const watchDeskAnalyses = define.function({
  async get({ request }) {
    const staff = await getAnalyst(request);
    return staff ? { analyses: listAnalyses(), authors: listAuthors(staff) } : null;
  },
  live: () => deskAnalysesKey,
});
