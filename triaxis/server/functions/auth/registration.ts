import { registerMember } from '../../auth/registration';
import { define } from '#server/define';

export const signUp = define.function({
  async post({ request }, name: string, email: string, password: string, destination: string) {
    return registerMember(request, name, email, password, destination);
  },
});
