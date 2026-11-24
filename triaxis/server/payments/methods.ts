import { paymentMethods } from '../../src/members/plans';
import { receivingWallet } from './crypto/tron';

/** The payment details the owner has set, by method. Unset details are null. */
export function paymentInstructions() {
  const configured: Record<string, string | undefined> = {
    bank: process.env.TRIAXIS_PAY_BANK,
    mobile_money: process.env.TRIAXIS_PAY_MOBILE_MONEY,
    usdt: process.env.TRIAXIS_PAY_USDT,
  };
  const automaticUsdt = receivingWallet() !== null;
  return paymentMethods.filter(method => !automaticUsdt || method.id !== 'usdt').map(method => ({
    method: method.id,
    label: method.label,
    details: configured[method.id]?.trim() || null,
  }));
}
