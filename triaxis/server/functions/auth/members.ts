import { define } from '../../define';
import { loginMember, registerMember } from '../../auth/routes';

export const signUp = define.function({
  async post({ request }, name: string, email: string, password: string, destination: string) {
    return registerMember(request, name, email, password, destination);
  },
});

export const memberLogin = define.function({
  async post({ request }, email: string, password: string) {
    return loginMember(request, email, password);
  },
});
