export const paymentQueueKey = ['payment-queue'] as const;

export function memberBillingKey(memberId: string) {
  return ['member-billing', memberId] as const;
}
