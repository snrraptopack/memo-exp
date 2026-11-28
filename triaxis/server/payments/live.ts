export const deskPaymentsKey = ['desk-payments'] as const;

export function memberBillingKey(memberId: string) {
  return ['member-billing', memberId] as const;
}
