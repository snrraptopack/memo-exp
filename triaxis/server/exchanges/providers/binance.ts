import { createHmac } from 'node:crypto';
import type { ExchangeCredentials } from '#server/exchanges/credentials';
import { demoAccount, type ConnectionCheck } from '#server/exchanges/providers/response';

export async function checkBinanceDemo(credentials: ExchangeCredentials): Promise<ConnectionCheck> {
  const query = new URLSearchParams({ timestamp: String(Date.now()) });
  const signature = createHmac('sha256', credentials.secret).update(query.toString()).digest('hex');
  query.set('signature', signature);

  const result = await demoAccount(`https://demo-fapi.binance.com/fapi/v1/accountConfig?${query}`, {
    'X-MBX-APIKEY': credentials.apiKey,
  });
  if ('failure' in result) return result.failure;
  if (typeof result.body.canTrade !== 'boolean') return 'rejected';
  if (!result.body.canTrade) return 'permissions';
  return 'connected';
}
