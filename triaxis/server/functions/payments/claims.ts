import { define } from '../../define';
import { memberOf, requireMember } from '../../auth/guards';
import { claimForMember } from '../../payments/claims';
import { paymentQueueKey } from '../../payments/live';

export const middleware = [requireMember];

export const claimPayment = define.function({
  async post({ state }, planId: string, axis: string, method: string, reference: string) {
    return claimForMember(memberOf(state), planId, axis, method, reference);
  },
  updates: () => paymentQueueKey,
});
