import { getAnalyst } from '../../auth/auth';
import { requireAdmin, requireStaff, staffOf } from '../../auth/guards';
import { define } from '../../define';
import { listPaymentsForReview } from '../../payments/ledger';
import { paymentQueueKey } from '../../payments/live';
import { decidePayment } from '../../payments/review';

export const middleware = [requireStaff, requireAdmin];

export const watchPaymentQueue = define.function({
  async get({ request }) {
    const staff = await getAnalyst(request);
    return staff?.role === 'admin' ? listPaymentsForReview() : null;
  },
  live: () => paymentQueueKey,
});

export const decideMemberPayment = define.function({
  async post({ state }, id: number, decision: 'approved' | 'rejected') {
    return decidePayment(id, decision, staffOf(state));
  },
  updates: () => paymentQueueKey,
});
