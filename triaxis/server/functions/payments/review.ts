import { requireAdmin, requireStaff, sameSite, staffOf } from '../../auth/guards';
import { define } from '../../define';
import { reviewClaim } from '../../members/payment-workflow';
import { paymentQueueKey, readPaymentQueue } from '../../members/payments';

export const middleware = [requireStaff, requireAdmin];

export const watchPaymentQueue = define.function({
  async get({ request }) {
    return await readPaymentQueue(request);
  },
  live: () => paymentQueueKey,
});

export const decideMemberPayment = define.function({
  middleware: [sameSite],
  async post({ state }, id: number, decision: 'approved' | 'rejected') {
    return reviewClaim(id, decision, staffOf(state));
  },
  updates: () => paymentQueueKey,
});
