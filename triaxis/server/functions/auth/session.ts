import { closeSession, loginAnalyst, loginMember } from '../../auth/session';
import { define } from '../../define';

export const login = define.function({
  async post({ request }, email: string, password: string) {
    return loginAnalyst(request, email, password);
  },
});

export const memberLogin = define.function({
  async post({ request }, email: string, password: string) {
    return loginMember(request, email, password);
  },
});

export const signOut = define.function({
  async post({ request }) {
    return closeSession(request);
  },
});
