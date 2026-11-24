import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { cryptoInvoices } from '../server/database/schema';
import { triaxisDatabase } from '../server/database/sqlite';
import { subscriptionExpiries } from '../server/members/subscriptions';
import { submitPayment } from '../server/payments/claims';
import { openCryptoInvoice, queueCryptoTransfer, readCryptoInvoice } from '../server/payments/crypto/invoices';
import { readCheckedCryptoInvoice } from '../server/payments/crypto/reconcile';
import { checkTronTransfer, tronAddress } from '../server/payments/crypto/tron';
import { listMemberPayments } from '../server/payments/ledger';
import { decidePayment } from '../server/payments/review';
import type { StaffMember } from '../src/desk/analysis';
import type { Member } from '../src/members/membership';

const wallet = 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
const contract = 'a614f803b6fd780986a42c78ec9c7f77e6ded13c';
const transferTopic = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const admin: StaffMember = { id: 'admin', name: 'Admin', role: 'admin' };
const testEnvironment = {
  TRIAXIS_DESK_DB: process.env.TRIAXIS_DESK_DB,
  TRIAXIS_TRON_WALLET: process.env.TRIAXIS_TRON_WALLET,
};

beforeAll(() => { process.env.TRIAXIS_DESK_DB = ':memory:'; });
beforeEach(() => { delete process.env.TRIAXIS_TRON_WALLET; });
afterEach(() => { mock.restore(); });
afterAll(() => {
  for (const [key, value] of Object.entries(testEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function member(id: string): Member {
  return { id, name: id, email: `${id}@example.test`, staffRole: null };
}

function start(id: string, axis = 'crypto') {
  process.env.TRIAXIS_TRON_WALLET = wallet;
  const checkout = openCryptoInvoice(member(id), 'single-1m', axis);
  if (!('id' in checkout)) throw new Error('Expected a checkout');

  return triaxisDatabase().select().from(cryptoInvoices).where(eq(cryptoInvoices.id, checkout.id)).get()!;
}

function transfer(amountUnits: number) {
  return {
    address: contract,
    topics: [transferTopic, '1'.repeat(64), tronAddress(wallet)!.padStart(64, '0')],
    data: amountUnits.toString(16).padStart(64, '0'),
  };
}

function replyWith(body: object) {
  return Object.assign(async () => Response.json(body), { preconnect: fetch.preconnect });
}

test('waits for finality, rejects a copied hash and activates the purchased axis once', async () => {
  const first = start('tron-first');
  const second = start('tron-second');
  const hash = 'a'.repeat(64);
  const now = Date.now();

  expect(openCryptoInvoice(member(first.userId), 'single-1m', 'crypto')).toEqual({ id: first.id });
  expect(first.amountUnits).not.toBe(second.amountUnits);
  expect(readCryptoInvoice(second.userId, first.id)).toBeNull();
  expect(queueCryptoTransfer(second.userId, first.id, hash)).toHaveProperty('status', 404);
  expect(queueCryptoTransfer(first.userId, first.id, 'wrong')).toHaveProperty('status', 400);
  expect(queueCryptoTransfer(first.userId, first.id, `0x${hash.toUpperCase()}`)).toEqual({ id: first.id });
  expect(queueCryptoTransfer(second.userId, second.id, hash)).toEqual({ id: second.id });

  const fetchReceipt = spyOn(globalThis, 'fetch').mockImplementation(replyWith({}));
  expect(await readCheckedCryptoInvoice(second.userId, first.id, now + 100)).toBeNull();
  expect(fetchReceipt).not.toHaveBeenCalled();
  await readCheckedCryptoInvoice(first.userId, first.id, now + 100);
  await readCheckedCryptoInvoice(first.userId, first.id, now + 1_000);
  expect(fetchReceipt).toHaveBeenCalledTimes(1);
  expect(readCryptoInvoice(first.userId, first.id)).toHaveProperty('status', 'checking');
  expect(listMemberPayments(first.userId)).toHaveLength(0);

  fetchReceipt.mockImplementation(replyWith({
    id: hash, blockTimeStamp: now + 1_000, receipt: { result: 'SUCCESS' }, log: [transfer(first.amountUnits)],
  }));
  await Promise.all([
    readCheckedCryptoInvoice(first.userId, first.id, now + 16_000),
    readCheckedCryptoInvoice(first.userId, first.id, now + 16_000),
    readCheckedCryptoInvoice(second.userId, second.id, now + 16_000),
  ]);
  expect(fetchReceipt).toHaveBeenCalledTimes(3);
  expect(fetchReceipt.mock.calls[0]?.[0]).toBe('https://api.trongrid.io/walletsolidity/gettransactioninfobyid');

  expect(readCryptoInvoice(first.userId, first.id)).toHaveProperty('status', 'paid');
  expect(readCryptoInvoice(second.userId, second.id)).toHaveProperty('status', 'rejected');
  expect(queueCryptoTransfer(first.userId, first.id, hash)).toEqual({ id: first.id });
  expect(listMemberPayments(first.userId)).toEqual([expect.objectContaining({
    method: 'usdt_tron', reference: hash, status: 'approved', axes: ['crypto'],
  })]);
  expect([...subscriptionExpiries(first.userId, new Date(now + 16_000).toISOString()).keys()]).toEqual(['crypto']);
  expect(listMemberPayments(second.userId)).toHaveLength(0);
});

test('only credits matching Tether events from the checkout window', async () => {
  const invoice = start('tron-mismatch');
  const hash = 'b'.repeat(64);
  const valid = transfer(invoice.amountUnits);
  const receipt = { id: hash, blockTimeStamp: invoice.createdAt + 1, receipt: { result: 'SUCCESS' }, log: [valid] };
  const variants = [
    { ...receipt, log: [{ ...valid, address: '2'.repeat(40) }] },
    { ...receipt, log: [{ ...valid, topics: [transferTopic, '1'.repeat(64), '0'.repeat(64)] }] },
    { ...receipt, log: [transfer(invoice.amountUnits + 1)] },
    { ...receipt, receipt: { result: 'REVERT' } },
    { ...receipt, blockTimeStamp: invoice.createdAt - 1 },
    { ...receipt, blockTimeStamp: invoice.expiresAt + 1 },
  ];
  const fetchReceipt = spyOn(globalThis, 'fetch');
  for (const invalid of variants) {
    fetchReceipt.mockImplementation(replyWith(invalid));
    expect(await checkTronTransfer(hash, invoice)).toHaveProperty('status', 'rejected');
  }
  fetchReceipt.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect(await checkTronTransfer(hash, invoice)).toEqual({ status: 'waiting' });
});

test('credits distinct transfers in the same exchange batch and blocks old manual claims', async () => {
  const hash = 'c'.repeat(64);
  const manual = submitPayment('tron-legacy', 'single-1m', 'crypto', 'usdt', `0x${hash.toUpperCase()}`);
  if (!('id' in manual)) throw new Error('Expected a manual payment');

  const first = start('tron-batch-first', 'forex');
  const second = start('tron-batch-second');
  queueCryptoTransfer(first.userId, first.id, hash);
  queueCryptoTransfer(second.userId, second.id, hash);
  const now = Date.now() + 100;
  spyOn(globalThis, 'fetch').mockImplementation(replyWith({
    id: hash, blockTimeStamp: now, receipt: { result: 'SUCCESS' },
    log: [transfer(first.amountUnits), transfer(second.amountUnits)],
  }));
  await readCheckedCryptoInvoice(first.userId, first.id, now);
  await readCheckedCryptoInvoice(second.userId, second.id, now);

  expect(readCryptoInvoice(first.userId, first.id)).toHaveProperty('status', 'paid');
  expect(readCryptoInvoice(second.userId, second.id)).toHaveProperty('status', 'paid');
  expect(decidePayment(manual.id, 'approved', admin)).toHaveProperty('status', 409);
});
