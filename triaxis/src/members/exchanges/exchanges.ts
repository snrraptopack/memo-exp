export const exchanges = [
  { id: 'okx', name: 'OKX', account: 'Demo Trading', passphrase: true },
  { id: 'binance', name: 'Binance', account: 'USD-M Futures Demo', passphrase: false },
] as const;

export type ExchangeId = (typeof exchanges)[number]['id'];

export interface ExchangeConnection {
  exchange: ExchangeId;
  keySuffix: string;
}

export function isExchange(value: unknown): value is ExchangeId {
  return exchanges.some(exchange => exchange.id === value);
}
