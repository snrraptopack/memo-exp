import { memberOf, requireMember, sameSite } from '../../auth/guards';
import { define } from '../../define';
import { memberBillingKey } from '../../members/live';
import { invoiceKey, openCryptoInvoice, queueCryptoTransfer } from '../../payments/crypto/invoices';

export const middleware = [sameSite, requireMember];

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
