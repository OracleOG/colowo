/**
 * Yearly earnings payout. The cooperative computes each member's earnings for
 * a year (lib/earnings.ts — monthly on the running savings balance) and then
 * declares what percentage is actually paid (e.g. 30% for 2023, 35% for 2024,
 * 50% for 2025). A run is prepared as a draft, reviewed, then posted.
 *
 * Method [CONFIRM with the cooperative]:
 *  - pay_out: the payout is recorded and listed for payment (cash/transfer);
 *    savings are not touched.
 *  - credit_savings: each payout is added to the member's savings as an
 *    "Earnings payout" transaction in the month it is posted.
 * A posted run can be reversed as a unit (savings credits are reversed too).
 */
import ExcelJS from "exceljs";
import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { dividendLines, dividendRuns, members, savingsTransactions, users, type DividendRun } from "@/db/schema";
import { applyPercent, computeYearEarnings } from "@/lib/earnings";
import { formatKobo, todayLagos } from "@/lib/format";
import { makePeriod, periodOf, type Period } from "@/lib/period";
import type { Permission } from "@/lib/permissions";
import { writeAudit, type Actor } from "./audit";
import { DomainError, isUniqueViolation } from "./errors";
import { getRates } from "./savings/ledger";
import { settings } from "./settings";

export type DividendActor = Actor & { permissions: Set<Permission> };

function need(actor: DividendActor, p: Permission) {
  if (!actor.permissions.has(p)) throw new DomainError("FORBIDDEN", "You don't have permission to do this.");
}

/** Each member's earnings for a completed year, straight from the savings ledger. */
export async function computeEarningsForYear(year: number) {
  const end = makePeriod(year + 1, 1);
  const rows = await db
    .select({ memberId: savingsTransactions.memberId, period: savingsTransactions.period, amount: sql<string>`sum(${savingsTransactions.amountKobo})` })
    .from(savingsTransactions)
    .where(lt(savingsTransactions.period, end))
    .groupBy(savingsTransactions.memberId, savingsTransactions.period);
  const byMember = new Map<number, Map<Period, number>>();
  for (const r of rows) {
    const m = byMember.get(r.memberId) ?? new Map<Period, number>();
    m.set(r.period, Number(r.amount));
    byMember.set(r.memberId, m);
  }
  const rates = await getRates();
  const out = [];
  for (const [memberId, movements] of byMember) {
    const e = computeYearEarnings(movements, year, rates);
    if (e.earningsKobo > 0) out.push({ memberId, ...e });
  }
  return out;
}

export async function prepareRun(
  actor: DividendActor,
  input: { year: number; payoutPercent: string; method: DividendRun["method"]; note?: string },
): Promise<DividendRun> {
  need(actor, "interest.run");
  const currentYear = Number(todayLagos().slice(0, 4));
  if (!Number.isInteger(input.year) || input.year < 2000 || input.year >= currentYear) {
    throw new DomainError("VALIDATION", "Choose a year that has ended. Earnings for the current year aren't final yet.", "year");
  }
  const pct = input.payoutPercent.trim();
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(pct) || Number(pct) > 100) throw new DomainError("VALIDATION", "Enter the payout percentage, e.g. 50.", "payoutPercent");
  if (!["pay_out", "credit_savings"].includes(input.method)) throw new DomainError("VALIDATION", "Choose how it will be paid.", "method");

  const earnings = await computeEarningsForYear(input.year);
  return db.transaction(async (tx) => {
    const [posted] = await tx.select({ id: dividendRuns.id }).from(dividendRuns).where(and(eq(dividendRuns.year, input.year), eq(dividendRuns.status, "posted")));
    if (posted) throw new DomainError("ALREADY_POSTED", `The ${input.year} payout has already been posted (run #${posted.id}). Reverse it first to redo it.`);
    // Only one draft per year: preparing again replaces it.
    const drafts = await tx.select({ id: dividendRuns.id }).from(dividendRuns).where(and(eq(dividendRuns.year, input.year), eq(dividendRuns.status, "draft")));
    for (const d of drafts) await tx.delete(dividendRuns).where(eq(dividendRuns.id, d.id));

    const lines = earnings.map((e) => ({ ...e, payoutKobo: applyPercent(e.earningsKobo, pct) }));
    const [run] = await tx
      .insert(dividendRuns)
      .values({
        year: input.year,
        payoutPercent: pct,
        method: input.method,
        note: input.note?.trim() || null,
        memberCount: lines.length,
        totalEarningsKobo: lines.reduce((s, l) => s + l.earningsKobo, 0),
        totalPayoutKobo: lines.reduce((s, l) => s + l.payoutKobo, 0),
        createdBy: actor.userId,
      })
      .returning();
    for (let i = 0; i < lines.length; i += 500) {
      await tx.insert(dividendLines).values(
        lines.slice(i, i + 500).map((l) => ({
          runId: run.id,
          memberId: l.memberId,
          openingKobo: l.openingKobo,
          contributionsKobo: l.movementsKobo,
          closingKobo: l.closingKobo,
          earningsKobo: l.earningsKobo,
          payoutKobo: l.payoutKobo,
        })),
      );
    }
    await writeAudit(tx, actor, {
      action: "dividend.prepare",
      entityType: "dividend_run",
      entityId: run.id,
      after: { year: run.year, percent: pct, method: run.method, members: run.memberCount, totalPayoutKobo: run.totalPayoutKobo },
    });
    return run;
  });
}

export async function postRun(actor: DividendActor, runId: number, expected: { count: number; totalKobo: number }) {
  need(actor, "interest.post");
  try {
    return await db.transaction(async (tx) => {
      const [run] = await tx.select().from(dividendRuns).where(eq(dividendRuns.id, runId)).for("update");
      if (!run) throw new DomainError("NOT_FOUND", "Payout run not found.");
      if (run.status !== "draft") throw new DomainError("INVALID_STATUS", `This run is already ${run.status}.`);
      if (run.memberCount !== expected.count || run.totalPayoutKobo !== expected.totalKobo) {
        throw new DomainError("STALE", "The figures changed since you reviewed them. Please check again.");
      }
      if (run.method === "credit_savings") {
        const lines = await tx.select().from(dividendLines).where(eq(dividendLines.runId, runId));
        const period = periodOf(todayLagos());
        for (const l of lines) {
          if (l.payoutKobo <= 0) continue;
          const [t] = await tx
            .insert(savingsTransactions)
            .values({
              memberId: l.memberId,
              period,
              txnDate: todayLagos(),
              type: "dividend",
              amountKobo: l.payoutKobo,
              source: "manual",
              dividendRunId: run.id,
              narration: `${run.year} earnings payout (${Number(run.payoutPercent)}% of ${formatKobo(l.earningsKobo)})`,
              createdBy: actor.userId,
            })
            .returning({ id: savingsTransactions.id });
          await tx.update(dividendLines).set({ savingsTxnId: t.id }).where(eq(dividendLines.id, l.id));
        }
      }
      await tx.update(dividendRuns).set({ status: "posted", postedBy: actor.userId, postedAt: new Date() }).where(eq(dividendRuns.id, runId));
      await writeAudit(tx, actor, {
        action: "dividend.post",
        entityType: "dividend_run",
        entityId: runId,
        after: { year: run.year, percent: run.payoutPercent, method: run.method, members: run.memberCount, totalPayoutKobo: run.totalPayoutKobo },
      });
      return run;
    });
  } catch (err) {
    if (isUniqueViolation(err, "dividend_runs_year_posted_uq")) throw new DomainError("ALREADY_POSTED", "A payout for this year has already been posted.");
    throw err;
  }
}

export async function reverseRun(actor: DividendActor, runId: number, reason: string) {
  need(actor, "interest.post");
  const why = reason.trim();
  if (!why) throw new DomainError("VALIDATION", "Give a reason for reversing.", "reason");
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(dividendRuns).where(eq(dividendRuns.id, runId)).for("update");
    if (!run || run.status !== "posted") throw new DomainError("INVALID_STATUS", "Only a posted run can be reversed.");
    const lines = await tx.select().from(dividendLines).where(eq(dividendLines.runId, runId));
    for (const l of lines) {
      if (!l.savingsTxnId) continue;
      const [orig] = await tx.select().from(savingsTransactions).where(eq(savingsTransactions.id, l.savingsTxnId));
      await tx.insert(savingsTransactions).values({
        memberId: orig.memberId,
        period: orig.period,
        txnDate: todayLagos(),
        type: "reversal",
        amountKobo: -orig.amountKobo,
        source: "manual",
        reversesId: orig.id,
        dividendRunId: run.id,
        narration: `Reversal of ${run.year} earnings payout: ${why}`,
        createdBy: actor.userId,
      });
    }
    await tx.update(dividendRuns).set({ status: "reversed", reversedBy: actor.userId, reversedAt: new Date() }).where(eq(dividendRuns.id, runId));
    await writeAudit(tx, actor, { action: "dividend.reverse", entityType: "dividend_run", entityId: runId, after: { reason: why } });
  });
}

export async function deleteDraft(actor: DividendActor, runId: number) {
  need(actor, "interest.run");
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(dividendRuns).where(eq(dividendRuns.id, runId)).for("update");
    if (!run || run.status !== "draft") throw new DomainError("INVALID_STATUS", "Only drafts can be deleted.");
    await tx.delete(dividendRuns).where(eq(dividendRuns.id, runId));
    await writeAudit(tx, actor, { action: "dividend.delete_draft", entityType: "dividend_run", entityId: runId, before: { year: run.year } });
  });
}

/* ---------------------------- queries & export ---------------------------- */

export async function listRuns() {
  return db
    .select({ run: dividendRuns, createdByName: users.displayName })
    .from(dividendRuns)
    .leftJoin(users, eq(users.id, dividendRuns.createdBy))
    .orderBy(desc(dividendRuns.year), desc(dividendRuns.id));
}

export async function getRun(runId: number) {
  const [run] = await db.select().from(dividendRuns).where(eq(dividendRuns.id, runId));
  if (!run) return null;
  const lines = await db
    .select({
      line: dividendLines,
      memberNo: members.memberNo,
      name: members.fullName,
      status: members.status,
      bankName: members.bankName,
      accountNumber: members.accountNumber,
    })
    .from(dividendLines)
    .innerJoin(members, eq(members.id, dividendLines.memberId))
    .where(eq(dividendLines.runId, runId))
    .orderBy(asc(members.memberNo));
  const people = await db
    .select({ id: users.id, name: users.displayName })
    .from(users)
    .where(sql`${users.id} in (${sql.join([run.createdBy ?? 0, run.postedBy ?? 0, run.reversedBy ?? 0].map((x) => sql`${x}`), sql`, `)})`);
  const nameOf = (id: number | null) => people.find((p) => p.id === id)?.name ?? null;
  return { run, lines, createdByName: nameOf(run.createdBy), postedByName: nameOf(run.postedBy), reversedByName: nameOf(run.reversedBy) };
}

export async function exportRun(runId: number) {
  const d = await getRun(runId);
  if (!d) return null;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`${d.run.year} payout`);
  ws.addRow([settings.coopName]).font = { bold: true, size: 13 };
  ws.addRow([`${d.run.year} earnings payout — ${Number(d.run.payoutPercent)}% of computed earnings · ${d.run.method === "pay_out" ? "paid out" : "credited to savings"} · ${d.run.status}`]).font = { bold: true };
  ws.addRow([]);
  const head = ws.addRow(["Member no.", "Name", "Status", "Bank", "Account no.", `Savings 1 Jan ${d.run.year}`, "Saved in year", `Savings 31 Dec ${d.run.year}`, "Computed earnings", "Payout"]);
  head.font = { bold: true };
  const NAIRA = '"₦"#,##0.00';
  for (const l of d.lines) {
    const r = ws.addRow([l.memberNo, l.name, l.status, l.bankName, l.accountNumber, l.line.openingKobo / 100, l.line.contributionsKobo / 100, l.line.closingKobo / 100, l.line.earningsKobo / 100, l.line.payoutKobo / 100]);
    for (const c of [6, 7, 8, 9, 10]) r.getCell(c).numFmt = NAIRA;
    r.getCell(5).numFmt = "@";
  }
  const t = ws.addRow(["", `Total (${d.lines.length} members)`, "", "", "", null, null, null, d.run.totalEarningsKobo / 100, d.run.totalPayoutKobo / 100]);
  t.font = { bold: true };
  t.getCell(9).numFmt = NAIRA;
  t.getCell(10).numFmt = NAIRA;
  ws.columns.forEach((c, i) => (c.width = [12, 28, 10, 14, 13, 15, 14, 15, 16, 14][i]));
  ws.views = [{ state: "frozen", ySplit: 4 }];
  return { fileName: `earnings-payout-${d.run.year}-run-${d.run.id}.xlsx`, content: Buffer.from(await wb.xlsx.writeBuffer()) };
}
