import { memberOf, requireMember } from '../../auth/guards';
import { define } from '../../define';
import { getMember } from '../../members/access';
import { invoiceKey, readCryptoInvoice } from '../../payments/crypto/invoices';

export const middleware = [requireMember];

export const watchCryptoCheckout = define.function({
  async get({ request }, id: string) {
    const signedIn = await getMember(request);
    return signedIn ? readCryptoInvoice(signedIn.member.id, id) : null;
  },
  live: ({ state }, id) => invoiceKey(memberOf(state).id, id),
  refresh: invoice => {
    if (!invoice || invoice.status === 'paid') return false;
    if (invoice.status === 'checking' && !invoice.canReplaceHash) return '5s';
    return invoice.expired ? false : '30s';
  },
});
