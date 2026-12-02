import { define } from '#server/define';
import { staffOf } from '#server/auth/guards';
import { createAnalysis, deleteAnalysisDraft, publishAnalysis, saveAnalysis } from '../../desk/analyses';
import { changeSignalAvailability } from '#server/desk/availability';
import { analystDraftsKey, deskDraftsKey } from '#server/desk/live';
import { signalFeedKey } from '#server/members/live';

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
