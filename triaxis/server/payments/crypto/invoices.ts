import { error } from '@memoized-dom/server';
import { and, count, desc, eq, gt, gte, isNotNull, lt, lte, ne } from 'drizzle-orm';
import type { Member } from '../../../src/members/membership';
import { findPlan, planAxes } from '../../../src/members/plans';
import { cryptoInvoices } from '../../database/schema';
import { triaxisDatabase } from '../../database/sqlite';
import { receivingWallet, transactionHash, usdtUnits } from './tron';

export type CryptoInvoice = typeof cryptoInvoices.$inferSelect;

const minute = 60_000;
const paymentWindow = 2 * 60 * minute;
export const checkWindow = 2 * 60 * minute;
// A receipt lookup has a five-second deadline. An interrupted read can be retried after this lease.
const receiptLease = 10_000;

export function invoiceKey(userId: string, id: string) {
  return ['crypto-invoice', userId, id] as const;
}

function invoiceForMember(userId: string, id: string) {
  return and(eq(cryptoInvoices.userId, userId), eq(cryptoInvoices.id, id));
}

export function readCryptoInvoice(userId: string, id: string, now = Date.now()) {
  const invoice = triaxisDatabase().select()
    .from(cryptoInvoices)
    .where(invoiceForMember(userId, id))
    .get();

  if (!invoice) {
    return null;
  }

  const { axes, amountUnits, wallet, expiresAt, status, message, hash } = invoice;

  return {
    id,
    axes,
    months: invoice.months,
    amount: (amountUnits / usdtUnits).toFixed(6),
    wallet,
    expiresAt: new Date(expiresAt).toISOString(),
    expired: expiresAt <= now,
    status,
    message,
    hash,
    canReplaceHash: status === 'checking' && now >= (invoice.stopCheckingAt ?? 0) - checkWindow + minute,
    stopCheckingAt: invoice.stopCheckingAt,
  };
}

export function listOpenCryptoInvoices(userId: string) {
  return triaxisDatabase().select({
    id: cryptoInvoices.id,
    axes: cryptoInvoices.axes,
    months: cryptoInvoices.months,
  })
    .from(cryptoInvoices)
    .where(and(eq(cryptoInvoices.userId, userId), ne(cryptoInvoices.status, 'paid')))
    .orderBy(desc(cryptoInvoices.createdAt))
    .limit(6)
    .all();
}

export function openCryptoInvoice(member: Member, planId: string, axis: string) {
  if (member.staffRole === 'admin') {
    return error({ message: 'Your account already has lifetime access to every axis.' }, { status: 403 });
  }

  const plan = findPlan(planId);
  if (!plan || plan.price === null) {
    return error({ message: 'Choose a plan that is on sale.' }, { status: 400 });
  }

  const axes = planAxes(plan, axis);
  if (axes.length === 0) {
    return error({ message: 'Choose the axis this plan is for.' }, { status: 400 });
  }

  const wallet = receivingWallet();
  if (!wallet) {
    return error({ message: 'USDT checkout is currently unavailable.' }, { status: 503 });
  }

  const now = Date.now();
  const price = plan.price;

  return triaxisDatabase().transaction(database => {
    const existing = database.select({ id: cryptoInvoices.id })
      .from(cryptoInvoices)
      .where(and(
        eq(cryptoInvoices.userId, member.id),
        eq(cryptoInvoices.planId, plan.id),
        eq(cryptoInvoices.axes, axes),
        eq(cryptoInvoices.wallet, wallet),
        eq(cryptoInvoices.price, price),
        ne(cryptoInvoices.status, 'paid'),
        gt(cryptoInvoices.expiresAt, now),
      )).get();

    if (existing) {
      return existing;
    }

    const recent = database.select({ count: count() })
      .from(cryptoInvoices)
      .where(and(eq(cryptoInvoices.userId, member.id), gte(cryptoInvoices.createdAt, now - 24 * 60 * minute)))
      .get();

    if (recent && recent.count >= 6) {
      return error({ message: 'You have reached today’s checkout limit. Resume a previous checkout below.' }, { status: 429 });
    }

    // Keep exact amounts unique for this wallet, including expired checkouts. A hash is public,
    // and a late or copied transfer must never match a second invoice.
    const baseAmount = price * usdtUnits;
    const ceiling = baseAmount + usdtUnits / 100;
    const last = database.select({ amountUnits: cryptoInvoices.amountUnits })
      .from(cryptoInvoices)
      .where(and(
        eq(cryptoInvoices.wallet, wallet),
        gt(cryptoInvoices.amountUnits, baseAmount),
        lt(cryptoInvoices.amountUnits, ceiling),
      ))
      .orderBy(desc(cryptoInvoices.amountUnits))
      .limit(1)
      .get();

    const amountUnits = (last?.amountUnits ?? baseAmount) + 1;
    if (amountUnits >= ceiling) {
      return error({ message: 'USDT checkout is currently unavailable. Contact Triaxis for help.' }, { status: 503 });
    }

    const id = crypto.randomUUID();
    database.insert(cryptoInvoices).values({
      id,
      userId: member.id,
      planId: plan.id,
      axes,
      wallet,
      months: plan.months,
      price,
      amountUnits,
      createdAt: now,
      expiresAt: now + paymentWindow,
      status: 'open',
    }).run();

    return { id };
  }, { behavior: 'immediate' });
}

export function queueCryptoTransfer(userId: string, id: string, rawHash: string) {
  const hash = transactionHash(rawHash);
  if (!hash) {
    return error({ message: 'Enter the 64-character transaction hash from your TRON withdrawal.' }, { status: 400 });
  }

  return triaxisDatabase().transaction(database => {
    const owned = invoiceForMember(userId, id);
    const invoice = database.select().from(cryptoInvoices).where(owned).get();

    if (!invoice) {
      return error({ message: 'This checkout could not be found.' }, { status: 404 });
    }

    if (invoice.status === 'paid') {
      return { id };
    }

    const now = Date.now();
    const submittedAt = (invoice.stopCheckingAt ?? 0) - checkWindow;

    if (invoice.status === 'checking') {
      if (invoice.hash === hash) {
        return { id };
      }

      if (now < submittedAt + minute) {
        return error({ message: 'A transaction is already being checked. Try again in a minute.' }, { status: 429 });
      }
    }

    // A member can still prove a transfer made inside the original payment window after it ends.
    // Keep a short cooldown between external requests, including after an immediate rejection.
    if (now < submittedAt + 15_000) {
      return error({ message: 'Wait a few seconds before submitting another transaction.' }, { status: 429 });
    }

    database.update(cryptoInvoices).set({
      status: 'checking',
      hash,
      message: null,
      nextCheckAt: now,
      stopCheckingAt: now + checkWindow,
    }).where(owned).run();

    return { id };
  }, { behavior: 'immediate' });
}

export function claimDueCryptoInvoice(userId: string, id: string, now: number) {
  return triaxisDatabase().update(cryptoInvoices)
    .set({ nextCheckAt: now + receiptLease })
    .where(and(
      invoiceForMember(userId, id),
      eq(cryptoInvoices.status, 'checking'),
      isNotNull(cryptoInvoices.hash),
      lte(cryptoInvoices.nextCheckAt, now),
    ))
    .returning()
    .get();
}
