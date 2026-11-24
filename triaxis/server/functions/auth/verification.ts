import { confirmVerification, resendVerification } from '../../auth/verification';
import { define } from '../../define';

export const verifyEmailAddress = define.function({
  async post({ request }, token: string, destination: string) {
    return await confirmVerification(request, token, destination);
  },
});

export const requestVerificationEmail = define.function({
  async post({ request }, email: string, destination: string) {
    return await resendVerification(request, email, destination);
  },
});
