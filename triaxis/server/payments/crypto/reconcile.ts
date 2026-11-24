import { and, eq } from 'drizzle-orm';
import { cryptoInvoices, payments } from '../../database/schema';
import { triaxisDatabase } from '../../database/sqlite';
import { define } from '../../define';
import { updateMemberAccess } from '../../members/live';
import { extendAccess } from '../../members/subscriptions';
import { memberBillingKey, paymentQueueKey } from '../live';
import { checkWindow, claimDueCryptoInvoice, invoiceKey, readCryptoInvoice, type CryptoInvoice } from './invoices';
import { approvedManualUsdt } from './references';
import { checkTronTransfer } from './tron';

async function reconcile(invoice: CryptoInvoice, now: number) {
  const { id, userId, hash, nextCheckAt, stopCheckingAt } = invoice;
  if (!hash || nextCheckAt === null || stopCheckingAt === null) {
    return;
  }

  const result = await checkTronTransfer(hash, invoice);

  const status = triaxisDatabase().transaction(database => {
    // The receipt may arrive after the member has replaced the hash or another reader has claimed it.
    const matching = and(
      eq(cryptoInvoices.id, id),
      eq(cryptoInvoices.status, 'checking'),
      eq(cryptoInvoices.hash, hash),
      eq(cryptoInvoices.stopCheckingAt, stopCheckingAt),
      eq(cryptoInvoices.nextCheckAt, nextCheckAt),
    );

    const current = database.select({ id: cryptoInvoices.id })
      .from(cryptoInvoices)
      .where(matching)
      .get();

    if (!current) {
      return null;
    }

    if (result.status === 'waiting' && now < stopCheckingAt) {
      const delay = receiptCheckDelay(stopCheckingAt, now);

      database.update(cryptoInvoices)
        .set({ nextCheckAt: Math.min(now + delay, stopCheckingAt) })
        .where(matching)
        .run();

      return null;
    }

    let message = 'TRON has not confirmed this transaction. Check the hash and submit it again if your withdrawal completes.';
    if (result.status === 'rejected') {
      message = result.message;
    }

    if (result.status === 'confirmed') {
      const used = database.select({ id: cryptoInvoices.id })
        .from(cryptoInvoices)
        .where(and(eq(cryptoInvoices.hash, hash), eq(cryptoInvoices.logIndex, result.logIndex)))
        .get();

      if (!used && !approvedManualUsdt(database, hash)) {
        const decidedAt = new Date(now).toISOString();
        const payment = database.insert(payments).values({
          userId,
          planId: invoice.planId,
          axes: invoice.axes,
          months: invoice.months,
          amount: invoice.price,
          currency: 'USD',
          method: 'usdt_tron',
          reference: hash,
          status: 'approved',
          createdAt: decidedAt,
          decidedAt,
        }).returning().get();

        extendAccess(database, payment, decidedAt);

        database.update(cryptoInvoices).set({
          status: 'paid',
          paymentId: payment.id,
          logIndex: result.logIndex,
          nextCheckAt: null,
        }).where(matching).run();

        return 'paid';
      }

      message = 'This transfer has already been credited. Check your payment history or contact Triaxis.';
    }

    database.update(cryptoInvoices)
      .set({ status: 'rejected', message, nextCheckAt: null })
      .where(matching)
      .run();

    return 'rejected';
  }, { behavior: 'immediate' });

  if (!status) {
    return;
  }

  define.invalidate(invoiceKey(userId, id));

  if (status === 'paid') {
    updateMemberAccess(userId);
    define.invalidate(paymentQueueKey);
  } else {
    define.invalidate(memberBillingKey(userId));
  }
}

export async function readCheckedCryptoInvoice(userId: string, id: string, now = Date.now()) {
  const due = claimDueCryptoInvoice(userId, id, now);
  if (due) {
    await reconcile(due, now);
  }

  return readCryptoInvoice(userId, id, now);
}

export function receiptCheckDelay(stopCheckingAt: number, now: number) {
  const submittedAt = stopCheckingAt - checkWindow;
  return now - submittedAt < 5 * 60_000 ? 15_000 : 60_000;
}
