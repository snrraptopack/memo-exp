import { memberOf, requireMember } from '#server/auth/guards';
import { define } from '#server/define';
import { demoConnectionsFor, linkDemoExchange, unlinkDemoExchange } from '../../exchanges/connections';
import { getMember } from '#server/members/access';

export const middleware = [requireMember];

export const watchExchangeConnections = define.function({
  async get({ request }) {
    const signedIn = await getMember(request);
    return signedIn ? demoConnectionsFor(signedIn.member.id) : null;
  },
  live: ({ state }) => ['exchange-connections', memberOf(state).id],
});

export const connectDemoExchange = define.function({
  async post({ state }, exchange: string, credentials: Record<string, unknown>) {
    return await linkDemoExchange(memberOf(state).id, exchange, credentials);
  },
  updates: ({ state }) => ['exchange-connections', memberOf(state).id],
});

export const disconnectDemoExchange = define.function({
  async post({ state }, exchange: string) {
    return unlinkDemoExchange(memberOf(state).id, exchange);
  },
  updates: ({ state }) => ['exchange-connections', memberOf(state).id],
});
