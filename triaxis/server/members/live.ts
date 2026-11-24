import { define } from '../define';
import { memberBillingKey } from '../payments/live';

export const signalFeedKey = ['signal-feed'] as const;

export function memberFeedKey(memberId: string) {
  return [...signalFeedKey, memberId] as const;
}

export function updateMemberAccess(memberId: string) {
  define.invalidate(memberFeedKey(memberId));
  define.invalidate(memberBillingKey(memberId));
}
