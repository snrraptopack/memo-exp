import { signalFeedKey } from '#server/members/live';

export const deskAnalysesKey = [...signalFeedKey, 'desk-analyses'] as const;
export const deskDraftsKey = [...signalFeedKey, 'desk-drafts'] as const;

export function analystDraftsKey(analystId: string) {
  return [...deskDraftsKey, analystId] as const;
}
