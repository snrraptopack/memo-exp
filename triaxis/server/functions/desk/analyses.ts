import { define } from '../../define';
import { requireStaff, sameSite, staffOf } from '../../auth/guards';
import { createAnalysis, deleteAnalysisDraft, publishAnalysis, saveAnalysis } from '../../desk/analyses';
import { changeSignalAvailability } from '../../desk/availability';
import { analystDraftsKey, deskDraftsKey } from '../../desk/live';
import { signalFeedKey } from '../../members/live';

export const middleware = [sameSite, requireStaff];

export const startAnalysis = define.function({
  async post({ state }) {
    return createAnalysis(staffOf(state));
  },
  updates: ({ state }) => analystDraftsKey(staffOf(state).id),
});

export const saveAnalysisDraft = define.function({
  async post({ state }, id: number, revision: number, fields: Record<string, unknown>) {
    return saveAnalysis(id, revision, fields, staffOf(state));
  },
  updates: () => deskDraftsKey,
});

export const deleteDraft = define.function({
  async post({ state }, id: number, revision: number) {
    return deleteAnalysisDraft(id, revision, staffOf(state));
  },
  updates: () => deskDraftsKey,
});

export const postAnalysis = define.function({
  async post({ state }, id: number, revision: number) {
    return publishAnalysis(id, revision, staffOf(state));
  },
  updates: () => signalFeedKey,
});

export const setPredictionAvailability = define.function({
  async post({ state }, id: number, availability: string) {
    return changeSignalAvailability(id, availability, staffOf(state));
  },
  updates: () => signalFeedKey,
});
