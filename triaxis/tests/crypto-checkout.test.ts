import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { triaxisDatabase } from '../server/database/sqlite';
import { subscriptionExpiries } from '../server/members/subscriptions';
import { listMemberPayments } from '../server/payments/ledger';
import { openHostedCheckout, readHostedCheckout, receiveCryptoPayment } from '../server/payments/crypto/hosted';
import { createNowPayments } from '../server/payments/crypto/nowpayments';

const databasePath = process.env.TRIAXIS_DESK_DB;
const settings = {
  origin: 'https://triaxis.example.test',
  apiKey: 'test-api-key',
  webhookSecret: 'test-ipn-key',
  sandbox: true,
};

beforeAll(() => { process.env.TRIAXIS_DESK_DB = ':memory:'; });
afterAll(() => {
  if (databasePath === undefined) delete process.env.TRIAXIS_DESK_DB;
  else process.env.TRIAXIS_DESK_DB = databasePath;
});

function member(id: string) {
  return { id, name: id, email: `${id}@example.test`, staffRole: null };
}

let nextInvoice = 0;

function gateway(invoiceHost = 'sandbox.nowpayments.io') {
  const invoices: Array<Record<string, unknown>> = [];
  const payments = new Map<string, Record<string, unknown>>();
  const provider = createNowPayments(settings, async (url, init) => {
    expect(new Headers(init.headers).get('x-api-key')).toBe(settings.apiKey);
    expect(url).toStartWith('https://api-sandbox.nowpayments.io/v1/');
    if (url.endsWith('/invoice')) {
      const body = JSON.parse(String(init.body));
      const id = String(++nextInvoice);
      invoices.push({ ...body, id });
      return Response.json({ id, invoice_url: `https://${invoiceHost}/payment/?iid=${id}` });
    }

    const payment = payments.get(new URL(url).pathname.split('/').at(-1)!);
    return Response.json(payment ?? null, { status: payment ? 200 : 503 });
  });
  return { provider, invoices, payments };
}

function signedNotice(id: string, paymentId: string, state = 'finished', key = settings.webhookSecret) {
  // Intentionally send keys out of order. The canonical payload follows provider order.
  const body = { payment_status: state, payment_id: paymentId, order_id: id };
  const canonical = JSON.stringify({ order_id: id, payment_id: paymentId, payment_status: state });
  const signature = createHmac('sha512', key).update(canonical).digest('hex');
  return new Request(`${settings.origin}/webhooks/nowpayments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nowpayments-sig': signature },
    body: JSON.stringify(body),
  });
}

async function open(account: string, client: ReturnType<typeof gateway>, axis = 'forex') {
  const result = await openHostedCheckout(triaxisDatabase(), client.provider, member(account), 'single-1m', axis);
  if (result instanceof Response) throw new Error(`Expected checkout, received ${result.status}`);
  return result.id;
}

function finished(client: ReturnType<typeof gateway>, checkout: string, paymentId: string) {
  const invoice = client.invoices.find((entry) => entry.order_id === checkout)!;
  const payment = {
    order_id: checkout,
    invoice_id: invoice.id,
    payment_id: paymentId,
    payment_status: 'finished',
    price_currency: 'usd',
    price_amount: invoice.price_amount,
    pay_amount: '35.000000',
    actually_paid: '35.000000',
  };
  client.payments.set(paymentId, payment);
  return payment;
}

test('creates a hosted invoice using the server plan and exposes it only to its member', async () => {
  const desk = triaxisDatabase();
  const client = gateway();
  const id = await open('buyer', client);
  expect(client.invoices).toHaveLength(1);
  expect(client.invoices[0]).toMatchObject({
    order_id: id,
    price_currency: 'usd',
    price_amount: 35,
    ipn_callback_url: `${settings.origin}/webhooks/nowpayments`,
    success_url: `${settings.origin}/subscribe/crypto/${id}`,
    cancel_url: `${settings.origin}/subscribe/crypto/${id}`,
  });
  expect(await open('buyer', client)).toBe(id);
  expect(client.invoices).toHaveLength(1);
  expect(readHostedCheckout(desk, 'someone-else', id)).toBeNull();
  expect(readHostedCheckout(desk, 'buyer', id)).toMatchObject({ paid: false, axes: ['forex'], sandbox: true });
  expect(subscriptionExpiries('buyer').size).toBe(0);

  expect(await openHostedCheckout(desk, client.provider, member('buyer'), 'all-1m', '')).toHaveProperty('status', 400);
  expect(await openHostedCheckout(desk, client.provider, member('buyer'), 'single-1m', 'other')).toHaveProperty('status', 400);
  const otherHost = gateway('nowpayments.io.example.test');
  expect(await openHostedCheckout(desk, otherHost.provider, member('bad-url'), 'single-1m', 'forex'))
    .toHaveProperty('status', 502);
});

test('credits a verified payment once and extends only the purchased axis on renewal', async () => {
  const desk = triaxisDatabase();
  const client = gateway();
  const id = await open('renewal', client, 'crypto');
  finished(client, id, '101');

  const confirm = (checkout: string, paymentId: string) => receiveCryptoPayment(signedNotice(checkout, paymentId), desk, client.provider);
  const duplicate = await Promise.all([confirm(id, '101'), confirm(id, '101')]);
  expect(duplicate.map(response => response.status)).toEqual([204, 204]);
  expect(readHostedCheckout(desk, 'renewal', id)?.paid).toBe(true);
  expect(listMemberPayments('renewal')).toHaveLength(1);
  const first = subscriptionExpiries('renewal').get('crypto');
  expect(first).toBeString();

  const renewal = await open('renewal', client, 'crypto');
  expect(renewal).not.toBe(id);
  const reused = await confirm(renewal, '101');
  expect(reused.status).toBe(422);
  finished(client, renewal, '102');
  expect((await confirm(renewal, '102')).status).toBe(204);
  const axes = subscriptionExpiries('renewal');
  expect([...axes.keys()]).toEqual(['crypto']);
  expect(axes.get('crypto')! > first!).toBe(true);
  expect(listMemberPayments('renewal')).toHaveLength(2);
});

test('concurrent submissions create one provider invoice', async () => {
  const client = gateway();
  const desk = triaxisDatabase();
  const buyer = member('simultaneous');
  const start = () => openHostedCheckout(desk, client.provider, buyer, 'single-1m', 'forex');

  const [first, second] = await Promise.all([start(), start()]);
  expect(first).toHaveProperty('id');
  expect(second).toHaveProperty('status', 409);
  expect(client.invoices).toHaveLength(1);
  expect(await start()).toEqual(first);
});

test('rejects forged notifications, wrong invoices and currencies, and insufficient payments', async () => {
  const desk = triaxisDatabase();
  const client = gateway();
  const id = await open('unpaid', client);
  const payment = finished(client, id, '103');
  const receive = (request: Request) => receiveCryptoPayment(request, desk, client.provider);

  expect((await receive(signedNotice(id, '103', 'finished', 'wrong key'))).status).toBe(401);
  expect((await receive(signedNotice(id, '103', 'partially_paid'))).status).toBe(204);
  expect((await receive(signedNotice(id, '104'))).status).toBe(502);

  for (const change of [
    { invoice_id: '999' },
    { price_amount: 34 },
    { price_currency: 'eur' },
    { actually_paid: '34.999999' },
  ]) {
    client.payments.set('103', { ...payment, ...change });
    expect((await receive(signedNotice(id, '103'))).status).toBe(422);
  }

  expect(readHostedCheckout(desk, 'unpaid', id)?.paid).toBe(false);
  expect(subscriptionExpiries('unpaid').size).toBe(0);
  expect(listMemberPayments('unpaid')).toEqual([]);
});
