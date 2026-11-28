import { error } from '@auwla/server';
import { and, count, desc, eq, gte, isNotNull, isNull, or } from 'drizzle-orm';
import type { Member } from '../../../src/members/membership';
import { findPlan, planAxes, planTitle } from '../../../src/members/plans';
import { hostedCheckouts, payments } from '../../database/schema';
import type { triaxisDatabase } from '../../database/sqlite';
import { define } from '../../define';
import { updateMemberAccess } from '../../members/live';
import { extendAccess } from '../../members/subscriptions';
import { deskPaymentsKey } from '../live';
import { paymentNumber, providerId, type NowPayments } from './nowpayments';

type Desk = ReturnType<typeof triaxisDatabase>;
type CheckoutRow = typeof hostedCheckouts.$inferSelect;
const hour = 60 * 60_000;

export function invoiceKey(userId: string, id: string) {
  return ['crypto-invoice', userId, id] as const;
}

export function readHostedCheckout(desk: Desk, userId: string, id: string) {
  const row = desk.select().from(hostedCheckouts)
    .where(and(eq(hostedCheckouts.userId, userId), eq(hostedCheckouts.id, id))).get();
  if (!row?.invoiceUrl) return null;

  return {
    id: row.id,
    axes: row.axes,
    months: row.months,
    price: row.price,
    checkoutUrl: row.invoiceUrl,
    paid: row.paymentId !== null,
    sandbox: row.sandbox,
  };
}

export function listOpenCheckouts(desk: Desk, userId: string) {
  return desk.select({ id: hostedCheckouts.id, axes: hostedCheckouts.axes, months: hostedCheckouts.months })
    .from(hostedCheckouts)
    .where(and(eq(hostedCheckouts.userId, userId), isNull(hostedCheckouts.paymentId), isNotNull(hostedCheckouts.invoiceUrl)))
    .orderBy(desc(hostedCheckouts.createdAt))
    .limit(6)
    .all();
}

export async function openHostedCheckout(desk: Desk, provider: NowPayments | null, member: Member, planId: string, axis: string) {
  if (member.staffRole === 'admin') {
    return error({ message: 'Your account already has access to every axis.' }, { status: 403 });
  }
  const plan = findPlan(planId);
  if (!plan || plan.price === null) return error({ message: 'Choose an available plan.' }, { status: 400 });
  const axes = planAxes(plan, axis);
  if (axes.length === 0) return error({ message: 'Choose the axis for this plan.' }, { status: 400 });
  if (!provider) return error({ message: 'Crypto checkout is currently unavailable.' }, { status: 503 });

  const price = plan.price;
  const now = Date.now();
  const reservation = desk.transaction(database => {
    const existing = database.select({ id: hostedCheckouts.id, invoiceUrl: hostedCheckouts.invoiceUrl })
      .from(hostedCheckouts)
      .where(and(
        eq(hostedCheckouts.userId, member.id), eq(hostedCheckouts.planId, plan.id),
        eq(hostedCheckouts.axes, axes), eq(hostedCheckouts.price, price), eq(hostedCheckouts.sandbox, provider.sandbox),
        isNull(hostedCheckouts.paymentId),
        or(isNotNull(hostedCheckouts.invoiceUrl), gte(hostedCheckouts.createdAt, new Date(now - 10_000).toISOString())),
        gte(hostedCheckouts.createdAt, new Date(now - 2 * hour).toISOString()),
      )).orderBy(desc(hostedCheckouts.createdAt)).get();
    if (existing?.invoiceUrl) return existing;
    if (existing) return error({ message: 'Your checkout is opening. Try again in a moment.' }, { status: 409 });

    const recent = database.select({ total: count() }).from(hostedCheckouts).where(and(
      eq(hostedCheckouts.userId, member.id), gte(hostedCheckouts.createdAt, new Date(now - 24 * hour).toISOString()),
    )).get();
    if ((recent?.total ?? 0) >= 6) {
      return error({ message: 'You reached today’s checkout limit. Open a recent checkout from Plans.' }, { status: 429 });
    }

    const id = crypto.randomUUID();
    database.insert(hostedCheckouts).values({
      id, userId: member.id, planId: plan.id, axes, months: plan.months, price,
      sandbox: provider.sandbox, createdAt: new Date(now).toISOString(),
    }).run();
    return { id, invoiceUrl: null };
  }, { behavior: 'immediate' });
  if (reservation instanceof Response) return reservation;
  if (reservation.invoiceUrl) return { id: reservation.id };

  const invoice = await provider.invoice(reservation.id, price, `Triaxis · ${planTitle(plan)}`);
  if (!invoice) {
    return error({ message: 'Crypto checkout could not start. Try again in a moment.' }, { status: 502 });
  }
  desk.update(hostedCheckouts).set(invoice).where(eq(hostedCheckouts.id, reservation.id)).run();
  return { id: reservation.id };
}

function creditPayment(desk: Desk, checkout: CheckoutRow, providerPaymentId: string) {
  return desk.transaction(database => {
    const current = database.select().from(hostedCheckouts).where(eq(hostedCheckouts.id, checkout.id)).get();
    if (!current || current.paymentId !== null) return false;

    const used = database.select({ id: hostedCheckouts.id }).from(hostedCheckouts)
      .where(eq(hostedCheckouts.providerPaymentId, providerPaymentId)).get();
    if (used) return false;

    const decidedAt = new Date().toISOString();
    const payment = database.insert(payments).values({
      userId: current.userId, planId: current.planId, axes: current.axes, months: current.months,
      amount: current.price, currency: 'USD', method: 'nowpayments', reference: providerPaymentId,
      status: 'approved', createdAt: decidedAt, decidedAt,
    }).returning().get();

    extendAccess(database, payment, decidedAt);
    database.update(hostedCheckouts).set({ providerPaymentId, paymentId: payment.id })
      .where(eq(hostedCheckouts.id, current.id)).run();
    return true;
  }, { behavior: 'immediate' });
}

export async function receiveCryptoPayment(request: Request, desk: Desk, provider: NowPayments | null): Promise<Response> {
  if (!provider) return new Response(null, { status: 503 });
  const body: unknown = await request.json().catch(() => null);
  const notice = await Promise.resolve().then(() => {
    return provider.notification(body, request.headers.get('x-nowpayments-sig'));
  }).catch(() => null);
  if (!notice) return new Response(null, { status: 401 });
  if (notice.payment_status !== 'finished') return new Response(null, { status: 204 });

  const paymentId = providerId(notice.payment_id);
  const orderId = notice.order_id;
  if (!paymentId || typeof orderId !== 'string') return new Response(null, { status: 400 });
  const checkout = desk.select().from(hostedCheckouts).where(eq(hostedCheckouts.id, orderId)).get();
  if (!checkout?.invoiceId || checkout.sandbox !== provider.sandbox) return new Response(null, { status: 404 });
  if (checkout.paymentId !== null) return new Response(null, { status: 204 });

  // Verify the provider's current record before granting access. The browser
  // return URL simply shows the checkout's stored state.
  const payment = await provider.payment(paymentId);
  if (!payment) return new Response(null, { status: 502 });
  if (payment.payment_status !== 'finished') return new Response(null, { status: 503 });
  const expected = paymentNumber(payment.pay_amount);
  const paid = paymentNumber(payment.actually_paid);
  if (providerId(payment.payment_id) !== paymentId || payment.order_id !== checkout.id ||
      providerId(payment.invoice_id) !== checkout.invoiceId || payment.price_currency !== 'usd' ||
      paymentNumber(payment.price_amount) !== checkout.price || expected === null || paid === null || paid < expected) {
    return new Response(null, { status: 422 });
  }

  if (creditPayment(desk, checkout, paymentId)) {
    define.invalidate(invoiceKey(checkout.userId, checkout.id));
    updateMemberAccess(checkout.userId);
    define.invalidate(deskPaymentsKey);
  }
  return new Response(null, { status: 204 });
}
