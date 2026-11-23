import { and, eq, gt, lte, max, min } from 'drizzle-orm';
import { subscriptions } from '../database/schema';
import { triaxisDatabase, type TriaxisQueries } from '../database/sqlite';

export function subscriptionExpiries(userId: string, now = new Date().toISOString()) {
  const rows = triaxisDatabase().select({ axis: subscriptions.axis, expiresAt: max(subscriptions.expiresAt) })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), gt(subscriptions.expiresAt, now)))
    .groupBy(subscriptions.axis)
    .having(lte(min(subscriptions.startsAt), now))
    .all();
  return new Map(rows.map(row => [row.axis, row.expiresAt]));
}

/** Add whole months, keeping the original day when the destination month has it. */
export function addMonths(start: string, months: number): string {
  const date = new Date(start);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString();
}

/** Called inside the payment decision transaction so access and approval commit together. */
export function extendAccess(
  database: TriaxisQueries,
  payment: { id: number; userId: string; axes: string[]; months: number },
  now: string,
) {
  for (const axis of payment.axes) {
    const current = database.select({ expiresAt: max(subscriptions.expiresAt) }).from(subscriptions)
      .where(and(eq(subscriptions.userId, payment.userId), eq(subscriptions.axis, axis), gt(subscriptions.expiresAt, now)))
      .get();
    const startsAt = current?.expiresAt ?? now;
    database.insert(subscriptions).values({
      userId: payment.userId,
      axis,
      startsAt,
      expiresAt: addMonths(startsAt, payment.months),
      source: 'payment',
      paymentId: payment.id,
    }).run();
  }
}
