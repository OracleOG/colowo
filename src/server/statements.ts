/**
 * Member statement for any period (from month … to month, inclusive):
 * savings opening → movements → closing, earnings for the years covered, and
 * each loan's opening owed → payout/repayments → closing owed.
 * Savings and loans are kept apart; nothing is netted.
 */
import { and, asc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { loanAccounts, loanSchemes, loanTransactions, members, savingsTransactions, type LoanTxn, type SavingsTxn } from "@/db/schema";
import { todayLagos } from "@/lib/format";
import { addMonths, isPeriod, makePeriod, periodOf, periodParts, type Period } from "@/lib/period";
import { DomainError } from "./errors";
import { getPassbook } from "./savings/ledger";

export type StatementRange = { from: Period; to: Period };

/** Default: January of this year to this month. Swaps or clamps bad input. */
export function normaliseRange(from?: string, to?: string): StatementRange {
  const now = periodOf(todayLagos());
  let f = from && isPeriod(from) ? from : makePeriod(periodParts(now).year, 1);
  let t = to && isPeriod(to) ? to : now;
  if (f > t) [f, t] = [t, f];
  return { from: f, to: t };
}

const orig = alias(savingsTransactions, "orig");

export async function getStatement(memberId: number, range: StatementRange) {
  const [member] = await db.select().from(members).where(eq(members.id, memberId));
  if (!member) throw new DomainError("NOT_FOUND", "Member not found.");
  const end = addMonths(range.to, 1); // exclusive upper bound

  // ---- Savings
  const [{ opening }] = await db
    .select({ opening: sql<string>`coalesce(sum(${savingsTransactions.amountKobo}), 0)` })
    .from(savingsTransactions)
    .where(and(eq(savingsTransactions.memberId, memberId), lt(savingsTransactions.period, range.from)));
  const savingsRows = await db
    .select({ t: savingsTransactions, kind: sql<SavingsTxn["type"]>`coalesce(${orig.type}, ${savingsTransactions.type})` })
    .from(savingsTransactions)
    .leftJoin(orig, eq(orig.id, savingsTransactions.reversesId))
    .where(and(eq(savingsTransactions.memberId, memberId), gte(savingsTransactions.period, range.from), lt(savingsTransactions.period, end)))
    .orderBy(asc(savingsTransactions.period), asc(savingsTransactions.id));
  const sumKind = (kinds: string[]) => savingsRows.filter((r) => kinds.includes(r.kind)).reduce((s, r) => s + r.t.amountKobo, 0);
  const savingsOpening = Number(opening);
  const savingsMoved = savingsRows.reduce((s, r) => s + r.t.amountKobo, 0);
  const savings = {
    openingKobo: savingsOpening,
    contributionsKobo: sumKind(["contribution", "migrated_opening"]),
    withdrawalsKobo: sumKind(["withdrawal"]),
    adjustmentsKobo: sumKind(["adjustment"]),
    dividendsKobo: sumKind(["dividend"]),
    closingKobo: savingsOpening + savingsMoved,
    lines: savingsRows.map((r) => ({ ...r.t, kind: r.kind })),
  };

  // Earnings for each calendar year the range touches.
  const fromYear = periodParts(range.from).year;
  const toYear = periodParts(range.to).year;
  const earnings = (await getPassbook(memberId)).filter((y) => y.year >= fromYear && y.year <= toYear).sort((a, b) => a.year - b.year);

  // ---- Loans paid out on or before the end of the range
  const accounts = await db
    .select({ acct: loanAccounts, schemeName: loanSchemes.name })
    .from(loanAccounts)
    .leftJoin(loanSchemes, eq(loanSchemes.id, loanAccounts.schemeId))
    .where(and(eq(loanAccounts.memberId, memberId), lte(sql`to_char(${loanAccounts.disbursedOn}, 'YYYY-MM')`, range.to)))
    .orderBy(asc(loanAccounts.disbursedOn));
  const loans = [];
  for (const { acct, schemeName } of accounts) {
    const txns = await db.select().from(loanTransactions).where(eq(loanTransactions.loanId, acct.id)).orderBy(asc(loanTransactions.period), asc(loanTransactions.id));
    const before = txns.filter((t) => t.period < range.from);
    const within = txns.filter((t) => t.period >= range.from && t.period <= range.to);
    const openingOwed = before.reduce((s, t) => s + t.amountKobo, 0);
    const closingOwed = openingOwed + within.reduce((s, t) => s + t.amountKobo, 0);
    if (openingOwed <= 0 && !within.length) continue; // finished before this period
    const sumType = (types: LoanTxn["type"][]) => within.filter((t) => types.includes(t.type)).reduce((s, t) => s + t.amountKobo, 0);
    loans.push({
      account: acct,
      schemeName,
      openingOwedKobo: openingOwed,
      paidOutKobo: sumType(["disbursement"]),
      interestKobo: sumType(["interest"]),
      repaidKobo: -within.filter((t) => t.type === "repayment" || t.type === "reversal").reduce((s, t) => s + t.amountKobo, 0),
      closingOwedKobo: closingOwed,
      lines: within,
    });
  }

  return { member, range, generatedOn: todayLagos(), savings, earnings, loans };
}

export type Statement = Awaited<ReturnType<typeof getStatement>>;
