import { sameSite } from '../../auth/guards';
import { finishPasswordReset, sendPasswordReset } from '../../auth/recovery';
import { define } from '../../define';

export const middleware = [sameSite];

export const requestPasswordResetLink = define.function({
  async post({ request }, email: string, next: string) {
    return sendPasswordReset(request, email, next);
  },
});

export const saveResetPassword = define.function({
  async post({ request }, token: string, password: string, next: string) {
    return finishPasswordReset(request, token, password, next);
  },
});
