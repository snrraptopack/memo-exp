import { error } from '@auwla/server';
import { define } from '../../define';

/** Everything in this folder needs a signed-in person. Signing in lives in `../auth`. */
export const middleware = [
  define.middleware((context, next) => {
    if (context.state.session === undefined) {
      return error({ message: 'Sign in to continue.' }, { status: 401 });
    }
    return next();
  }),
];
