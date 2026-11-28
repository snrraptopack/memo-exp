import { getAnalyst } from '#server/auth/auth';
import { requireAdmin, requireStaff } from '#server/auth/guards';
import { define } from '#server/define';
import { listDeskPayments } from '#server/payments/ledger';
import { deskPaymentsKey } from '#server/payments/live';

export const middleware = [requireStaff, requireAdmin];

export const watchDeskPayments = define.function({
  async get({ request, services }) {
    const staff = await getAnalyst(request);
    return staff?.role === 'admin' ? listDeskPayments(services.desk) : null;
  },
  live: () => deskPaymentsKey,
});
