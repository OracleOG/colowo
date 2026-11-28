/**
 * Loan accounts and the loan ledger (docs/LOANS.md §3–4).
 *
 * A loan account opens when its payout is recorded. Its ledger holds the
 * disbursement and interest (positive) and repayments (negative); what the
 * member owes is the sum. Rows are never edited — corrections are reversals.
 * A loan completes automatically when the balance reaches zero.
 */
import { and, asc, desc, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type DbOrTx } from "@/db";
import {
  loanAccounts,
  loanApplications,
  loanEvents,
  loanSchemes,
  loanTransactions,
  members,
  users,
  type LoanAccount,
  type LoanOffer,
  type LoanTxn,
} from "@/db/schema";
import { formatDate, todayLagos } from "@/lib/format";
import { isPeriod, periodOf, periodParts, type Period } from "@/lib/period";
import { writeAudit, type Actor } from "../audit";
import { DomainError, isUniqueViolation } from "../errors";

/* ---------------------------- balances ---------------------------- */

export async function outstandingKobo(tx: DbOrTx, loanId: number): Promise<number> {
  const [r] = await tx
    .select({ total: sql<string>`coalesce(sum(${loanTransactions.amountKobo}), 0)` })
    .from(loanTransactions)
    .where(eq(loanTransactions.loanId, loanId));
  return Number(r.total);
}

function monthsBetween(from: Period, to: Period): number {
  const a = periodParts(from), b = periodParts(to);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

export type LoanPosition = {
  owedKobo: number; // what the member still owes
  repaidKobo: number; // repayments net of reversals
  monthsDue: number; // instalments that have fallen due by this month
  expectedByNowKobo: number;
  arrearsKobo: number; // due but not paid
  nextInstalmentKobo: number;
  monthsLeft: number;
};

/** Where a loan stands this month. */
export function loanPosition(account: Pick<LoanAccount, "totalKobo" | "instalmentKobo" | "tenureMonths" | "firstRepaymentPeriod">, owedKobo: number, today: Period = periodOf(todayLagos())): LoanPosition {
  const repaidKobo = account.totalKobo - owedKobo;
  const monthsDue = Math.max(0, Math.min(account.tenureMonths, monthsBetween(account.firstRepaymentPeriod, today) + 1));
  const expectedByNowKobo = Math.min(account.totalKobo, account.instalmentKobo * monthsDue);
  const arrearsKobo = Math.max(0, expectedByNowKobo - repaidKobo);
  return {
    owedKobo,
    repaidKobo,
    monthsDue,
    expectedByNowKobo,
    arrearsKobo,
    nextInstalmentKobo: Math.min(account.instalmentKobo, Math.max(owedKobo, 0)),
    monthsLeft: owedKobo <= 0 ? 0 : Math.ceil(owedKobo / account.instalmentKobo),
  };
}

/** Keep status in step with the balance: zero → completed; owing again (after a reversal) → active. */
async function syncStatus(tx: DbOrTx, actor: Actor, loanId: number) {
  const [acct] = await tx.select().from(loanAccounts).where(eq(loanAccounts.id, loanId));
  if (acct.status === "written_off") return;
  const owed = await outstandingKobo(tx, loanId);
  if (owed <= 0 && acct.status === "active") {
    await tx.update(loanAccounts).set({ status: "completed", completedAt: new Date() }).where(eq(loanAccounts.id, loanId));
    await tx.insert(loanEvents).values({ applicationId: acct.applicationId, kind: "completed", note: "Loan fully repaid", actorUserId: actor.userId });
    await writeAudit(tx, actor, { action: "loan.completed", entityType: "loan_account", entityId: loanId });
  } else if (owed > 0 && acct.status === "completed") {
    await tx.update(loanAccounts).set({ status: "active", completedAt: null }).where(eq(loanAccounts.id, loanId));
    await tx.insert(loanEvents).values({ applicationId: acct.applicationId, kind: "reopened", note: "Balance owing again after a correction", actorUserId: actor.userId });
  }
}

/* ---------------------------- opening a loan ---------------------------- */

/** Called by payout commit, inside its transaction. */
export async function openLoanAccount(
  tx: DbOrTx,
  actor: Actor,
  input: { applicationId: number; offer: LoanOffer; paidOn: string; reference: string | null; payoutRowId: number | null },
): Promise<LoanAccount> {
  const [app] = await tx.select().from(loanApplications).where(eq(loanApplications.id, input.applicationId)).for("update");
  if (app.status !== "accepted") throw new DomainError("INVALID_STATUS", `Application #${app.id} is ${app.status}, not accepted.`);
  const { offer } = input;
  const period = periodOf(input.paidOn);
  const [acct] = await tx
    .insert(loanAccounts)
    .values({
      memberId: app.memberId,
      applicationId: app.id,
      offerId: offer.id,
      loanType: app.loanType,
      schemeId: app.schemeId,
      principalKobo: offer.amountKobo,
      interestKobo: offer.interestKobo,
      totalKobo: offer.totalKobo,
      instalmentKobo: offer.instalmentKobo,
      tenureMonths: offer.tenureMonths,
      firstRepaymentPeriod: offer.firstRepaymentPeriod,
      disbursedOn: input.paidOn,
      payoutRowId: input.payoutRowId,
    })
    .returning();
  const base = { loanId: acct.id, memberId: app.memberId, period, txnDate: input.paidOn, source: "payout" as const, payoutRowId: input.payoutRowId, reference: input.reference, createdBy: actor.userId };
  await tx.insert(loanTransactions).values({ ...base, type: "disbursement", amountKobo: offer.amountKobo, narration: "Loan paid out" });
  if (offer.interestKobo > 0) {
    await tx.insert(loanTransactions).values({ ...base, type: "interest", amountKobo: offer.interestKobo, narration: `Interest ${Number(offer.ratePercent)}% flat` });
  }
  await tx.update(loanApplications).set({ status: "disbursed" }).where(eq(loanApplications.id, app.id));
  await tx.insert(loanEvents).values({
    applicationId: app.id,
    kind: "disbursed",
    note: `₦${(offer.amountKobo / 100).toLocaleString("en-NG")} paid on ${formatDate(input.paidOn)}${input.reference ? ` (ref ${input.reference})` : ""}`,
    actorUserId: actor.userId,
  });
  await writeAudit(tx, actor, { action: "loan.disbursed", entityType: "loan_account", entityId: acct.id, after: { applicationId: app.id, paidOn: input.paidOn, amountKobo: offer.amountKobo, reference: input.reference } });
  return acct;
}

/* ---------------------------- repayments ---------------------------- */

export type RepaymentInput = {
  loanId: number;
  amountKobo: number; // positive
  period: Period; // month the repayment is for
  txnDate: string;
  reference?: string | null;
  narration?: string | null;
  source: "manual" | "import" | "upload";
  importKey?: string | null;
  importBatchId?: number | null;
  importRowId?: number | null;
  uploadRowId?: number | null;
};

/** Post a repayment inside the caller's transaction. Refuses overpayment (never silently absorbed). */
export async function postRepayment(tx: DbOrTx, actor: Actor, input: RepaymentInput): Promise<LoanTxn> {
  if (!Number.isSafeInteger(input.amountKobo) || input.amountKobo <= 0) throw new DomainError("VALIDATION", "Enter an amount greater than zero.", "amount");
  if (!isPeriod(input.period)) throw new DomainError("VALIDATION", "Choose the month this repayment is for.", "period");
  const [acct] = await tx.select().from(loanAccounts).where(eq(loanAccounts.id, input.loanId)).for("update");
  if (!acct) throw new DomainError("NOT_FOUND", "Loan not found.");
  if (acct.status !== "active") throw new DomainError("LOAN_CLOSED", `This loan is ${acct.status}; there is nothing to repay.`);
  const owed = await outstandingKobo(tx, acct.id);
  if (input.amountKobo > owed) {
    throw new DomainError("OVERPAYMENT", `That is more than the ₦${(owed / 100).toLocaleString("en-NG")} still owed on this loan.`, "amount", { owedKobo: owed });
  }
  const [row] = await tx
    .insert(loanTransactions)
    .values({
      loanId: acct.id,
      memberId: acct.memberId,
      period: input.period,
      txnDate: input.txnDate,
      type: "repayment",
      amountKobo: -input.amountKobo,
      source: input.source,
      importKey: input.importKey ?? null,
      importBatchId: input.importBatchId ?? null,
      importRowId: input.importRowId ?? null,
      uploadRowId: input.uploadRowId ?? null,
      reference: input.reference?.trim() || null,
      narration: input.narration?.trim() || (input.source === "import" ? "Payroll deduction" : "Repayment"),
      createdBy: actor.userId,
    })
    .returning();
  await syncStatus(tx, actor, acct.id);
  return row;
}

/** A cash/transfer repayment recorded by an officer. Several per month are fine. */
export async function recordManualRepayment(
  actor: Actor,
  input: { loanId: number; amountKobo: number; period: Period; txnDate?: string; reference?: string; narration?: string },
) {
  const txnDate = input.txnDate || todayLagos();
  if (txnDate > todayLagos()) throw new DomainError("VALIDATION", "The date can't be in the future.", "txnDate");
  if (!input.reference?.trim() && !input.narration?.trim()) {
    throw new DomainError("VALIDATION", "Add a receipt or transfer reference.", "reference");
  }
  return db.transaction(async (tx) => {
    const row = await postRepayment(tx, actor, { ...input, txnDate, source: "manual" });
    await writeAudit(tx, actor, { action: "loan.repayment", entityType: "loan_txn", entityId: row.id, after: { loanId: input.loanId, amountKobo: input.amountKobo, period: input.period, reference: input.reference } });
    return row;
  });
}

export async function reverseLoanTransaction(actor: Actor, txnId: number, reason: string) {
  const why = reason.trim();
  if (!why) throw new DomainError("VALIDATION", "Give a reason for the reversal.", "reason");
  try {
    return await db.transaction(async (tx) => {
      const [orig] = await tx.select().from(loanTransactions).where(eq(loanTransactions.id, txnId));
      if (!orig) throw new DomainError("NOT_FOUND", "Transaction not found.");
      if (orig.type === "reversal") throw new DomainError("INVALID", "A reversal can't itself be reversed.");
      if (orig.type === "disbursement" || orig.type === "interest") {
        throw new DomainError("INVALID", "Payouts and interest can't be reversed here; contact an administrator.");
      }
      await tx.select({ id: loanAccounts.id }).from(loanAccounts).where(eq(loanAccounts.id, orig.loanId)).for("update");
      const [existing] = await tx.select({ id: loanTransactions.id }).from(loanTransactions).where(eq(loanTransactions.reversesId, orig.id));
      if (existing) throw new DomainError("ALREADY_REVERSED", "This transaction has already been reversed.");
      const [row] = await tx
        .insert(loanTransactions)
        .values({
          loanId: orig.loanId,
          memberId: orig.memberId,
          period: orig.period,
          txnDate: todayLagos(),
          type: "reversal",
          amountKobo: -orig.amountKobo,
          source: "manual",
          reversesId: orig.id,
          narration: `Reversal: ${why}`,
          createdBy: actor.userId,
        })
        .returning();
      await syncStatus(tx, actor, orig.loanId);
      await writeAudit(tx, actor, { action: "loan.reversal", entityType: "loan_txn", entityId: orig.id, after: { reversalId: row.id, reason: why } });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new DomainError("ALREADY_REVERSED", "This transaction has already been reversed.");
    throw err;
  }
}

/* ---------------------------- payroll allocation support ---------------------------- */

export type DueLoan = { loanId: number; memberId: number; instalmentKobo: number; owedKobo: number; loanType: LoanAccount["loanType"] };

/**
 * Loans that should take a payroll repayment for this month: active, repayments
 * started, still owing, and not already paid from payroll this month.
 * Ordered regular → commodity → special, then oldest first.
 */
export async function dueLoansByMember(tx: DbOrTx, period: Period, memberIds: number[]): Promise<Map<number, DueLoan[]>> {
  const out = new Map<number, DueLoan[]>();
  if (!memberIds.length) return out;
  const rows = await tx
    .select({
      loanId: loanAccounts.id,
      memberId: loanAccounts.memberId,
      instalmentKobo: loanAccounts.instalmentKobo,
      loanType: loanAccounts.loanType,
      owed: sql<string>`(select coalesce(sum(t.amount_kobo), 0) from loan_transactions t where t.loan_id = ${loanAccounts.id})`,
      paidThisPeriod: sql<boolean>`exists (select 1 from loan_transactions t where t.import_key = ${loanAccounts.id}::text || ':' || ${period})`,
    })
    .from(loanAccounts)
    .where(and(eq(loanAccounts.status, "active"), lte(loanAccounts.firstRepaymentPeriod, period), inArray(loanAccounts.memberId, memberIds)))
    .orderBy(sql`case ${loanAccounts.loanType} when 'regular' then 1 when 'commodity' then 2 else 3 end`, asc(loanAccounts.disbursedOn), asc(loanAccounts.id));
  for (const r of rows) {
    const owed = Number(r.owed);
    if (owed <= 0 || r.paidThisPeriod) continue;
    out.set(r.memberId, [...(out.get(r.memberId) ?? []), { loanId: r.loanId, memberId: r.memberId, instalmentKobo: r.instalmentKobo, owedKobo: owed, loanType: r.loanType }]);
  }
  return out;
}

/** Members who already have a payroll loan repayment for this month (for ALREADY_POSTED). */
export async function membersWithPayrollLoanRepayment(tx: DbOrTx, period: Period): Promise<number[]> {
  const rows = await tx
    .selectDistinct({ memberId: loanTransactions.memberId })
    .from(loanTransactions)
    .where(and(eq(loanTransactions.period, period), isNotNull(loanTransactions.importKey)));
  return rows.map((r) => r.memberId);
}

/* ---------------------------- queries ---------------------------- */

export type LoanWithPosition = LoanAccount & { schemeName: string | null; position: LoanPosition };

export async function loansForMember(memberId: number): Promise<LoanWithPosition[]> {
  const rows = await db
    .select({
      acct: loanAccounts,
      schemeName: loanSchemes.name,
      owed: sql<string>`(select coalesce(sum(t.amount_kobo), 0) from loan_transactions t where t.loan_id = ${loanAccounts.id})`,
    })
    .from(loanAccounts)
    .leftJoin(loanSchemes, eq(loanSchemes.id, loanAccounts.schemeId))
    .where(eq(loanAccounts.memberId, memberId))
    .orderBy(desc(loanAccounts.disbursedOn), desc(loanAccounts.id));
  return rows.map((r) => ({ ...r.acct, schemeName: r.schemeName, position: loanPosition(r.acct, Number(r.owed)) }));
}

export async function getLoanAccountByApplication(applicationId: number) {
  const [acct] = await db.select().from(loanAccounts).where(eq(loanAccounts.applicationId, applicationId));
  if (!acct) return null;
  const owed = await outstandingKobo(db, acct.id);
  return { ...acct, position: loanPosition(acct, owed) };
}

const reversal = alias(loanTransactions, "reversal");

export async function listLoanTransactions(loanId: number) {
  const rows = await db
    .select({ t: loanTransactions, createdByName: users.displayName, reversedById: reversal.id })
    .from(loanTransactions)
    .leftJoin(users, eq(users.id, loanTransactions.createdBy))
    .leftJoin(reversal, eq(reversal.reversesId, loanTransactions.id))
    .where(eq(loanTransactions.loanId, loanId))
    .orderBy(desc(loanTransactions.period), desc(loanTransactions.id));
  return rows.map((r) => ({ ...r.t, createdByName: r.createdByName, reversedById: r.reversedById }));
}

/** Every loan (active or completed) with what's owed — for scheme and staff views. */
export async function listLoanAccounts(opts: { schemeId?: number; status?: LoanAccount["status"] } = {}) {
  const conds = [];
  if (opts.schemeId) conds.push(eq(loanAccounts.schemeId, opts.schemeId));
  if (opts.status) conds.push(eq(loanAccounts.status, opts.status));
  const rows = await db
    .select({
      acct: loanAccounts,
      memberNo: members.memberNo,
      memberName: members.fullName,
      schemeName: loanSchemes.name,
      owed: sql<string>`(select coalesce(sum(t.amount_kobo), 0) from loan_transactions t where t.loan_id = ${loanAccounts.id})`,
    })
    .from(loanAccounts)
    .innerJoin(members, eq(members.id, loanAccounts.memberId))
    .leftJoin(loanSchemes, eq(loanSchemes.id, loanAccounts.schemeId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(loanAccounts.disbursedOn), desc(loanAccounts.id))
    .limit(1000);
  return rows.map((r) => ({ ...r.acct, memberNo: r.memberNo, memberName: r.memberName, schemeName: r.schemeName, position: loanPosition(r.acct, Number(r.owed)) }));
}
