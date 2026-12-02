import { createHmac } from 'node:crypto';
import type { ExchangeCredentials } from '../credentials';
import { demoAccount, type ConnectionCheck } from './response';

const accountPath = '/api/v5/account/config';

export async function checkOkxDemo(credentials: ExchangeCredentials): Promise<ConnectionCheck> {
  const timestamp = new Date().toISOString();

  const signature = createHmac('sha256', credentials.secret)
    .update(`${timestamp}GET${accountPath}`)
    .digest('base64');

  const result = await demoAccount(`https://openapi.okx.com${accountPath}`, {
    'OK-ACCESS-KEY': credentials.apiKey,
    'OK-ACCESS-SIGN': signature,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': credentials.passphrase,
    'x-simulated-trading': '1',
  });
  if ('failure' in result) return result.failure;

  const account: unknown = Array.isArray(result.body.data) ? result.body.data[0] : undefined;


  if (result.body.code !== '0' || !account || typeof account !== 'object'){
     return 'rejected'
  }

  const { perm, acctLv } = account as { perm?: unknown; acctLv?: unknown };

  if (typeof perm !== 'string'){
    return 'rejected'
  }
  const permissions = perm.split(',').map(value => value.trim());

  if (!permissions.includes('trade') || permissions.includes('withdraw')){
     return 'permissions';
  }

  if (acctLv === '1') {
      return 'futures-required';
  }
  return 'connected';
}
