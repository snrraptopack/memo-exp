import { define } from '../../define';
import { memberOf, requireMember, sameSite } from '../../auth/guards';
import { claimForMember } from '../../members/payment-workflow';
import { paymentQueueKey } from '../../members/payments';

export const middleware = [sameSite, requireMember];

export const claimPayment = define.function({
  async post({ state }, planId: string, axis: string, method: string, reference: string) {
    return claimForMember(memberOf(state), planId, axis, method, reference);
  },
  updates: () => paymentQueueKey,
});
