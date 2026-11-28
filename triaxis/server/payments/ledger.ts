import { desc, eq, getTableColumns } from 'drizzle-orm';
import type { DeskPayment, PaymentSummary } from '../../src/members/membership';
import { payments, users } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';

type PaymentRow = typeof payments.$inferSelect;

export function summaryOf(row: PaymentRow): PaymentSummary {
  return {
    id: row.id,
    planId: row.planId,
    axes: row.axes,
    months: row.months,
    amount: row.amount,
    method: row.method,
    reference: row.reference,
    status: row.status,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
  };
}

export function listMemberPayments(userId: string, desk = triaxisDatabase()): PaymentSummary[] {
  const rows = desk.select()
    .from(payments)
    .where(eq(payments.userId, userId))
    .orderBy(desc(payments.createdAt), desc(payments.id))
    .limit(20)
    .all();

  return rows.map(summaryOf);
}

export function listDeskPayments(desk: ReturnType<typeof triaxisDatabase>): DeskPayment[] {
  const rows = desk.select({
    ...getTableColumns(payments),
    memberName: users.name,
    memberEmail: users.email,
  })
    .from(payments)
    .leftJoin(users, eq(users.id, payments.userId))
    .where(eq(payments.status, 'approved'))
    .orderBy(desc(payments.createdAt), desc(payments.id))
    .limit(200)
    .all();

  return rows.map(row => ({
    ...summaryOf(row),
    member: {
      id: row.userId,
      name: row.memberName || row.memberEmail || 'Deleted member',
      email: row.memberEmail ?? '',
    },
  }));
}
