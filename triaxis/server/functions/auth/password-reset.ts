import { finishPasswordReset, sendPasswordReset } from '#server/auth/recovery';
import { define } from '#server/define';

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
