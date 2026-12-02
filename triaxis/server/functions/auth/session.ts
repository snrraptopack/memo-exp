import { closeSession, loginMember } from '../../auth/session';
import { define } from '#server/define';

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
