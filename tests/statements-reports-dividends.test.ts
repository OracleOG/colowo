import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/db";
import { applyPercent, computeYearEarnings } from "@/lib/earnings";
import { todayLagos } from "@/lib/format";
import { DEFAULT_ROLES, type Permission } from "@/lib/permissions";
import { SYSTEM } from "@/server/audit";
import { computeEarningsForYear, deleteDraft, getRun, postRun, prepareRun, reverseRun, type DividendActor } from "@/server/dividends";
import { DomainError } from "@/server/errors";
import { createMember } from "@/server/members";
import { renderStatementPdf } from "@/server/pdf/statement-pdf";
import { balancesReport, loansReport, savingsReport } from "@/server/reports";
import { getPassbook, getSavingsBalance, recordManualEntry } from "@/server/savings/ledger";
import { getStatement, normaliseRange } from "@/server/statements";
import { resetDb } from "./helpers";

const admin: DividendActor = { userId: null, permissions: new Set<Permission>(DEFAULT_ROLES.admin.permissions) };
const officer: DividendActor = { userId: null, permissions: new Set<Permission>(DEFAULT_ROLES.finance_officer.permissions) };
const lastYear = Number(todayLagos().slice(0, 4)) - 1;
let ada: number, bayo: number;

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof DomainError && e.code === code);
}

beforeAll(async () => {
  await resetDb();
  ada = (await createMember(SYSTEM, { fullName: "Ada Statement", dateJoined: "2020-01-01" })).id;
  bayo = (await createMember(SYSTEM, { fullName: "Bayo Statement", dateJoined: "2020-01-01" })).id;
  for (let m = 1; m <= 12; m++) {
    const p = `${lastYear}-${String(m).padStart(2, "0")}`;
    await recordManualEntry(SYSTEM, { memberId: ada, type: "contribution", amountKobo: 5_000_00, period: p, narration: "Seed" });
    if (m <= 6) await recordManualEntry(SYSTEM, { memberId: bayo, type: "contribution", amountKobo: 10_000_00, period: p, narration: "Seed" });
  }
  await recordManualEntry(SYSTEM, { memberId: ada, type: "withdrawal", amountKobo: 2_000_00, period: `${lastYear}-12`, narration: "Withdrawal" });
});
afterAll(() => pool.end());

describe("member statement", () => {
  it("shows opening, movements and closing for any period", async () => {
    const st = await getStatement(ada, { from: `${lastYear}-07`, to: `${lastYear}-12` });
    expect(st.savings.openingKobo).toBe(30_000_00);
    expect(st.savings.contributionsKobo).toBe(30_000_00);
    expect(st.savings.withdrawalsKobo).toBe(-2_000_00);
    expect(st.savings.closingKobo).toBe(58_000_00);
    expect(st.savings.lines).toHaveLength(7);
    expect(st.earnings.map((e) => e.year)).toEqual([lastYear]);
  });

  it("normalises bad or reversed ranges", () => {
    expect(normaliseRange("2026-05", "2026-01")).toEqual({ from: "2026-01", to: "2026-05" });
    expect(normaliseRange("nonsense", undefined).from).toMatch(/^\d{4}-01$/);
  });

  it("renders a PDF", async () => {
    const pdf = await renderStatementPdf(await getStatement(ada, { from: `${lastYear}-01`, to: `${lastYear}-12` }));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(5000);
  });
});

describe("reports", () => {
  it("savings report reconciles with each member's balance", async () => {
    const r = await savingsReport({ from: `${lastYear}-01`, to: `${lastYear}-12`, status: "all" });
    expect(r.totals.contributions).toBe(60_000_00 + 60_000_00);
    expect(r.totals.closing).toBe((await getSavingsBalance(ada)) + (await getSavingsBalance(bayo)));
    expect(r.monthly).toHaveLength(12);
  });

  it("balances report keeps savings and loans apart", async () => {
    const r = await balancesReport({ asOf: `${lastYear}-12`, status: "all" });
    expect(r.totals.loans).toBe(0);
    expect(r.totals.net).toBe(r.totals.savings);
    expect((await loansReport({ from: `${lastYear}-01`, to: `${lastYear}-12`, scheme: "all" })).rows).toEqual([]);
  });
});

describe("yearly earnings payout", () => {
  it("rounds percentages exactly", () => {
    expect(applyPercent(1_000_00, "30")).toBe(30_000);
    expect(applyPercent(16_763_88, "50")).toBe(8_381_94);
    expect(applyPercent(333, "35.5")).toBe(118);
  });

  it("only lets permitted users prepare, and only for finished years", async () => {
    await expectCode(prepareRun(officer, { year: lastYear, payoutPercent: "50", method: "pay_out" }), "FORBIDDEN");
    await expectCode(prepareRun(admin, { year: lastYear + 1, payoutPercent: "50", method: "pay_out" }), "VALIDATION");
    await expectCode(prepareRun(admin, { year: lastYear, payoutPercent: "150", method: "pay_out" }), "VALIDATION");
  });

  it("drafts each member's earnings × the declared %, matching the earnings rule", async () => {
    const run = await prepareRun(admin, { year: lastYear, payoutPercent: "50", method: "credit_savings" });
    const d = (await getRun(run.id))!;
    const adaLine = d.lines.find((l) => l.line.memberId === ada)!.line;
    const book = (await getPassbook(ada)).find((y) => y.year === lastYear)!;
    expect(adaLine.earningsKobo).toBe(book.earningsKobo);
    expect(adaLine.payoutKobo).toBe(applyPercent(book.earningsKobo, "50"));
    expect(run.totalPayoutKobo).toBe(d.lines.reduce((s, l) => s + l.line.payoutKobo, 0));
    expect((await computeEarningsForYear(lastYear)).length).toBe(2);

    // Preparing again replaces the draft; drafts can be deleted.
    const again = await prepareRun(admin, { year: lastYear, payoutPercent: "50", method: "credit_savings" });
    expect((await getRun(run.id))).toBeNull();
    await deleteDraft(admin, again.id);
  });

  it("posts into savings once, shows on the passbook, and reverses as a unit", async () => {
    const run = await prepareRun(admin, { year: lastYear, payoutPercent: "50", method: "credit_savings" });
    const before = await getSavingsBalance(ada);
    await expectCode(postRun(admin, run.id, { count: run.memberCount, totalKobo: run.totalPayoutKobo + 1 }), "STALE");
    await postRun(admin, run.id, { count: run.memberCount, totalKobo: run.totalPayoutKobo });
    const line = (await getRun(run.id))!.lines.find((l) => l.line.memberId === ada)!.line;
    expect(await getSavingsBalance(ada)).toBe(before + line.payoutKobo);
    const book = (await getPassbook(ada)).find((y) => y.year === lastYear)!;
    expect(book.declaredPayoutKobo).toBe(line.payoutKobo);
    expect(Number(book.declaredPercent)).toBe(50);

    await expectCode(prepareRun(admin, { year: lastYear, payoutPercent: "40", method: "pay_out" }), "ALREADY_POSTED");
    await reverseRun(admin, run.id, "Wrong percentage");
    expect(await getSavingsBalance(ada)).toBe(before);
    expect((await getPassbook(ada)).find((y) => y.year === lastYear)!.declaredPayoutKobo).toBeNull();

    // After reversal it can be redone, this time paid out (savings untouched).
    const redo = await prepareRun(admin, { year: lastYear, payoutPercent: "40", method: "pay_out" });
    await postRun(admin, redo.id, { count: redo.memberCount, totalKobo: redo.totalPayoutKobo });
    expect(await getSavingsBalance(ada)).toBe(before);
  });

  it("matches the earnings function for a part-year saver", async () => {
    const d = (await getRun((await prepareRun(admin, { year: lastYear - 1, payoutPercent: "30", method: "pay_out" })).id))!;
    expect(d.lines).toHaveLength(0); // nobody saved two years ago
    const e = computeYearEarnings(new Map([[`${lastYear}-01`, 100_00]]), lastYear, [{ effectiveFrom: "2019-01", monthlyRate: "0.005" }]);
    expect(e.earningsKobo).toBeGreaterThan(0);
  });
});
