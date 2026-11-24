import { error } from '@memoized-dom/server';
import { isSameOrigin } from '../auth/request';
import { define } from '../define';
import { privateResponse } from '../http/responses';

export const middleware = [
  define.middleware(async (_context, next) => {
    const response = await next();
    return privateResponse(response);
  }),
  define.middleware(({ request }, next) => {
    const changesData = request.method !== 'GET' && request.method !== 'HEAD';
    if (changesData && !isSameOrigin(request)) {
      return error({ message: 'Use the Triaxis site for this.' }, { status: 403 });
    }

    return next();
  }),
];
