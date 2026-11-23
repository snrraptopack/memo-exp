import { and, eq, sql } from 'drizzle-orm';
import { cryptoInvoices, payments } from '../../database/schema';
import type { TriaxisQueries } from '../../database/sqlite';

/** Legacy manual approvals cover the entire hash. Automatic approvals identify one log. */
export function approvedManualUsdt(database: TriaxisQueries, hash: string) {
  return database.select({ id: payments.id }).from(payments).where(and(
    eq(payments.method, 'usdt'), eq(payments.status, 'approved'),
    sql`lower(${payments.reference}) in (${hash}, ${`0x${hash}`})`,
  )).get();
}

export function paidTronTransfer(database: TriaxisQueries, hash: string) {
  return database.select({ id: cryptoInvoices.paymentId }).from(cryptoInvoices).where(and(
    eq(cryptoInvoices.hash, hash), eq(cryptoInvoices.status, 'paid'),
  )).get();
}
