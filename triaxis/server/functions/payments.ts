import { error } from '@memoized-dom/server';
import { define } from '../define';
import { memberOf, requireMember, sameSite } from '../auth/guards';
import { submitPayment } from '../members/payments';

export const middleware = [sameSite, requireMember];

export const claimPayment = define.function({
  async post({ state }, planId: string, axis: string, method: string, reference: string) {
    const member = memberOf(state);
    if (member.staffRole === 'admin') {
      return error({ message: 'Your account already has lifetime access to every axis.' }, { status: 403 });
    }
    return submitPayment(member.id, planId, axis, method, reference);
  },
});
