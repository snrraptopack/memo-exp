import { define } from '../define';
import { createNowPayments, nowPaymentsSettings } from '../payments/crypto/nowpayments';

export const cryptoCheckout = define.service('cryptoCheckout', () => {
  const settings = nowPaymentsSettings();
  return settings && createNowPayments(settings);
});
