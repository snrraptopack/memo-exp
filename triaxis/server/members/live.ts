import { define } from '../define';

export const signalFeedKey = ['signal-feed'] as const;
export const deskAnalysesKey = [...signalFeedKey, 'desk-analyses'] as const;

export function memberFeedKey(memberId: string) {
  return [...signalFeedKey, memberId] as const;
}

export function memberBillingKey(memberId: string) {
  return ['member-billing', memberId] as const;
}

export function updateMemberAccess(memberId: string) {
  define.invalidate(memberFeedKey(memberId));
  define.invalidate(memberBillingKey(memberId));
}
