import { createHmac, timingSafeEqual } from 'node:crypto';

export interface NowPaymentsSettings {
  origin: string;
  apiKey: string;
  webhookSecret: string;
  sandbox: boolean;
}

export function nowPaymentsSettings(): NowPaymentsSettings | null {
  const origin = process.env.TRIAXIS_CHECKOUT_ORIGIN?.trim();
  const apiKey = process.env.NOWPAYMENTS_API_KEY?.trim();
  const webhookSecret = process.env.NOWPAYMENTS_IPN_SECRET?.trim();
  if (!origin || !apiKey || !webhookSecret || !URL.canParse(origin)) return null;

  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== `${url.origin}/`) return null;

  return { origin: url.origin, apiKey, webhookSecret, sandbox: process.env.NOWPAYMENTS_SANDBOX !== 'false' };
}

export function providerId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === 'string' && /^[1-9]\d{0,31}$/.test(value) ? value : null;
}

export function paymentNumber(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value))) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

type Send = (url: string, options: RequestInit) => Promise<Response>;

export function createNowPayments(settings: NowPaymentsSettings, send: Send = fetch) {
  const base = settings.sandbox ? 'https://api-sandbox.nowpayments.io/v1/' : 'https://api.nowpayments.io/v1/';

  async function request(path: string, body?: object) {
    const response = await send(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-api-key': settings.apiKey, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    if (!response?.ok) {
      await response?.body?.cancel().catch(() => undefined);
      return null;
    }

    return record(await response.json().catch(() => null));
  }

  return {
    sandbox: settings.sandbox,
    async invoice(id: string, price: number, description: string) {
      const checkout = `${settings.origin}/subscribe/crypto/${id}`;
      const result = await request('invoice', {
        price_amount: price,
        price_currency: 'usd',
        order_id: id,
        order_description: description,
        ipn_callback_url: `${settings.origin}/webhooks/nowpayments`,
        success_url: checkout,
        cancel_url: checkout,
      });
      const invoiceId = providerId(result?.id);
      const invoiceUrl = result?.invoice_url;
      if (!invoiceId || typeof invoiceUrl !== 'string' || !URL.canParse(invoiceUrl)) return null;

      const url = new URL(invoiceUrl);
      const providerHost = url.hostname === 'nowpayments.io' || url.hostname.endsWith('.nowpayments.io');
      if (!providerHost || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      return { invoiceId, invoiceUrl: url.href };
    },
    payment(id: string) {
      return request(`payment/${id}`);
    },
    notification(body: unknown, signature: string | null) {
      const notice = record(body);
      if (!notice || !signature || !/^[0-9a-f]{128}$/i.test(signature)) return null;

      // Match the provider's JSON serialization and alphabetical field order.
      const serialized = JSON.stringify(notice, Object.keys(notice).sort());
      const expected = createHmac('sha512', settings.webhookSecret).update(serialized).digest();
      return timingSafeEqual(expected, Buffer.from(signature, 'hex')) ? notice : null;
    },
  };
}

export type NowPayments = ReturnType<typeof createNowPayments>;
