import { memberOf, requireMember } from '../../auth/guards';
import { define } from '../../define';
import { getMember } from '../../members/access';
import { invoiceKey, openCryptoInvoice, queueCryptoTransfer } from '../../payments/crypto/invoices';
import { readCheckedCryptoInvoice, receiptCheckDelay } from '../../payments/crypto/reconcile';
import { memberBillingKey } from '../../payments/live';

export const middleware = [requireMember];

export const watchCryptoCheckout = define.function({
  async get({ request }, id: string) {
    const signedIn = await getMember(request);
    if (!signedIn) {
      return null;
    }

    return readCheckedCryptoInvoice(signedIn.member.id, id);
  },
  live: ({ state }, id) => invoiceKey(memberOf(state).id, id),
  refresh: invoice => {
    if (!invoice || invoice.status === 'paid') {
      return false;
    }

    const now = Date.now();
    let next = invoice.expired ? Infinity : Date.parse(invoice.expiresAt);

    if (invoice.status === 'checking' && invoice.stopCheckingAt !== null) {
      const delay = receiptCheckDelay(invoice.stopCheckingAt, now);
      const deadline = Math.max(now + 1_000, invoice.stopCheckingAt);
      next = Math.min(next, now + delay, deadline);
    }

    if (!Number.isFinite(next)) {
      return false;
    }

    return `${Math.max(1, Math.ceil((next - now) / 1_000))}s`;
  },
});

export const createCryptoCheckout = define.function({
  async post({ state }, planId: string, axis: string) {
    return openCryptoInvoice(memberOf(state), planId, axis);
  },
  updates: ({ state }) => memberBillingKey(memberOf(state).id),
});

export const submitCryptoHash = define.function({
  async post({ state }, id: string, hash: string) {
    return queueCryptoTransfer(memberOf(state).id, id, hash);
  },
  updates: ({ state }, id) => invoiceKey(memberOf(state).id, id),
});
