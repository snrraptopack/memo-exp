import { and, eq } from 'drizzle-orm';
import { cryptoInvoices, payments } from '../../database/schema';
import { triaxisDatabase } from '../../database/sqlite';
import { define } from '../../define';
import { memberBillingKey, updateMemberAccess } from '../../members/live';
import { paymentQueueKey } from '../../members/payments';
import { extendAccess } from '../../members/subscriptions';
import { checkWindow, dueCryptoInvoices, invoiceKey, type CryptoInvoice } from './invoices';
import { approvedManualUsdt } from './references';
import { checkTronTransfer } from './tron';

async function reconcile(invoice: CryptoInvoice, now: number) {
  const { id, userId, hash } = invoice;
  if (!hash) return;

  const result = await checkTronTransfer(hash, invoice);
  const status = triaxisDatabase().transaction(database => {
    const matching = and(
      eq(cryptoInvoices.id, id), eq(cryptoInvoices.status, 'checking'), eq(cryptoInvoices.hash, hash),
      eq(cryptoInvoices.stopCheckingAt, invoice.stopCheckingAt ?? 0),
    );
    const current = database.select({ id: cryptoInvoices.id }).from(cryptoInvoices).where(matching).get();
    if (!current) return null;

    if (result.status === 'waiting' && now < (invoice.stopCheckingAt ?? 0)) {
      const submittedAt = (invoice.stopCheckingAt ?? now) - checkWindow;
      const delay = now - submittedAt < 5 * 60_000 ? 15_000 : 60_000;
      database.update(cryptoInvoices).set({ nextCheckAt: now + delay }).where(matching).run();
      return null;
    }

    let message = 'TRON has not confirmed this transaction. Check the hash and submit it again if your withdrawal completes.';
    if (result.status === 'rejected') message = result.message;
    if (result.status === 'confirmed') {
      const used = database.select({ id: cryptoInvoices.id }).from(cryptoInvoices)
        .where(and(eq(cryptoInvoices.hash, hash), eq(cryptoInvoices.logIndex, result.logIndex))).get();
      if (!used && !approvedManualUsdt(database, hash)) {
        const decidedAt = new Date(now).toISOString();
        const payment = database.insert(payments).values({
          userId, planId: invoice.planId, axes: invoice.axes, months: invoice.months,
          amount: invoice.price, currency: 'USD', method: 'usdt_tron', reference: hash, status: 'approved',
          createdAt: decidedAt, decidedAt,
        }).returning().get();
        extendAccess(database, payment, decidedAt);
        database.update(cryptoInvoices).set({
          status: 'paid', paymentId: payment.id, logIndex: result.logIndex, nextCheckAt: null,
        }).where(matching).run();
        return 'paid';
      }
      message = 'This transfer has already been credited. Check your payment history or contact Triaxis.';
    }

    database.update(cryptoInvoices).set({ status: 'rejected', message, nextCheckAt: null }).where(matching).run();
    return 'rejected';
  }, { behavior: 'immediate' });

  if (status) define.invalidate(invoiceKey(userId, id));
  if (status === 'paid') {
    updateMemberAccess(userId);
    define.invalidate(paymentQueueKey);
  } else if (status === 'rejected') {
    define.invalidate(memberBillingKey(userId));
  }
}

export async function reconcileCryptoTransfers(now = Date.now()) {
  await Promise.all(dueCryptoInvoices(now).map(invoice => reconcile(invoice, now)));
}

export function startCryptoPaymentChecks() {
  let checking = false;
  setInterval(() => {
    if (checking) return;
    checking = true;
    void reconcileCryptoTransfers()
      .catch(reason => console.error('Triaxis could not check TRON payments.', reason))
      .finally(() => { checking = false; });
  }, 5_000).unref();
}
