import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { importRows, loanAccounts, loanTransactions, payoutRows } from "@/db/schema";
import { todayLagos } from "@/lib/format";
import { DEFAULT_ROLES, type Permission } from "@/lib/permissions";
import { addMonths, formatPeriod, periodOf } from "@/lib/period";
import { SYSTEM } from "@/server/audit";
import { DomainError } from "@/server/errors";
import { buildKadunaPayrollFile } from "@/server/imports/sample-file";
import { commitBatch, getBatchSummary, uploadBatch } from "@/server/imports/service";
import { applyForLoan, getApplicationDetail, makeOffer, respondToOffer, type LoanActor } from "@/server/loans/applications";
import { getLoanAccountByApplication, outstandingKobo, recordManualRepayment, reverseLoanTransaction } from "@/server/loans/ledger";
import { applyPayoutUpload, buildPayoutSheet, commitPayoutBatch, createPayoutBatch, getPayoutBatch, setPayoutRow } from "@/server/loans/payouts";
import { buildRepaymentTemplate, commitRepayments, getRepaymentBatch, uploadRepayments } from "@/server/loans/repayment-upload";
import { createMember } from "@/server/members";
import { getSavingsBalance } from "@/server/savings/ledger";
import { resetDb } from "./helpers";

const perms = (role: string) => new Set<Permission>(DEFAULT_ROLES[role].permissions);
const officer: LoanActor = { userId: null, memberId: null, permissions: perms("loan_officer") };
const approver: LoanActor = { userId: null, memberId: null, permissions: perms("loan_approver") };
const today = todayLagos();
const thisMonth = periodOf(today);
const nextMonth = addMonths(thisMonth, 1);

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof DomainError && e.code === code);
}

/** Member with an accepted loan: ₦100,000 at 10% over 10 months → ₦11,000 a month from next month. */
async function memberWithAcceptedLoan(name: string, emp: string, amountNaira = 100_000) {
  const m = await createMember(SYSTEM, { fullName: name, employeeNo: emp, dateJoined: "2021-01-01" });
  const app = await applyForLoan(officer, { memberId: m.id, loanType: "regular", requestedKobo: amountNaira * 100, purpose: "Test" });
  await makeOffer(approver, app.id, { amountKobo: amountNaira * 100, ratePercent: "10", tenureMonths: 10, firstRepaymentPeriod: nextMonth });
  await respondToOffer(officer, app.id, { response: "accepted" });
  return { member: m, app };
}

let A: Awaited<ReturnType<typeof memberWithAcceptedLoan>>, B: typeof A, C: typeof A;

beforeAll(async () => {
  await resetDb();
  A = await memberWithAcceptedLoan("Ada Payout", "EMP1000001");
  B = await memberWithAcceptedLoan("Bayo Payout", "EMP1000002");
  C = await memberWithAcceptedLoan("Chi Unpaid", "EMP1000003", 50_000);
});
afterAll(() => pool.end());

describe("payouts", () => {
  let batchId: number;

  it("lists accepted loans, checks what was paid, and opens loan accounts on commit", async () => {
    const batch = await createPayoutBatch(SYSTEM, { name: "November payouts" });
    batchId = batch.id;
    await expectCode(createPayoutBatch(SYSTEM, { name: "again" }), "NOTHING_TO_PAY"); // all are in the open list
    const d = (await getPayoutBatch(batchId))!;
    expect(d.counts.total).toBe(3);
    const rowOf = (appId: number) => d.rows.find((r) => r.app.id === appId)!.row;

    // Wrong amount is an error; the right one is ready.
    await setPayoutRow(SYSTEM, rowOf(A.app.id).id, { amount: "90,000", paidOn: today, reference: "TRF-1" });
    expect((await getPayoutBatch(batchId))!.rows.find((r) => r.app.id === A.app.id)!.row.status).toBe("error");
    await setPayoutRow(SYSTEM, rowOf(A.app.id).id, { amount: "100,000", paidOn: today, reference: "TRF-1" });

    // B is filled in through the Excel sheet, round-tripped like the officer would.
    const sheet = (await buildPayoutSheet(batchId))!;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(sheet.content as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    ws.eachRow((row) => {
      if (row.getCell(1).value === rowOf(B.app.id).id) {
        row.getCell(15).value = 100000;
        row.getCell(16).value = today.split("-").reverse().join("/"); // 28/11/2026 style
        row.getCell(17).value = "TRF-2";
      }
    });
    const res = await applyPayoutUpload(SYSTEM, batchId, "filled.xlsx", Buffer.from(await wb.xlsx.writeBuffer()));
    expect(res.problems).toEqual([]);

    const ready = (await getPayoutBatch(batchId))!;
    expect(ready.counts).toMatchObject({ ready: 2, unpaid: 1 });
    await expectCode(commitPayoutBatch(SYSTEM, batchId, { count: 1, totalKobo: 100_000_00 }), "STALE");
    await commitPayoutBatch(SYSTEM, batchId, { count: 2, totalKobo: 200_000_00 });

    const acct = (await getLoanAccountByApplication(A.app.id))!;
    expect(acct).toMatchObject({ principalKobo: 100_000_00, totalKobo: 110_000_00, status: "active", disbursedOn: today });
    expect(acct.position.owedKobo).toBe(110_000_00);
    expect((await getApplicationDetail(A.app.id))!.app.status).toBe("disbursed");
    // C wasn't paid: still accepted, and can go in the next list.
    expect((await getApplicationDetail(C.app.id))!.app.status).toBe("accepted");
    const next = await createPayoutBatch(SYSTEM, { name: "Late payouts" });
    expect((await getPayoutBatch(next.id))!.counts.total).toBe(1);
  });

  it("never changes a loan's agreed terms (database rule)", async () => {
    const acct = (await getLoanAccountByApplication(A.app.id))!;
    await expect(db.update(loanAccounts).set({ totalKobo: 1 }).where(eq(loanAccounts.id, acct.id))).rejects.toThrow();
    await expect(db.update(loanTransactions).set({ amountKobo: 1 }).where(eq(loanTransactions.loanId, acct.id))).rejects.toThrow();
    const [row] = await db.select().from(payoutRows).where(eq(payoutRows.applicationId, A.app.id));
    expect(row.status).toBe("paid");
  });
});

describe("repayments", () => {
  it("takes several manual repayments in a month, refuses overpayment, completes, and reopens on reversal", async () => {
    const acct = (await getLoanAccountByApplication(A.app.id))!;
    await recordManualRepayment(SYSTEM, { loanId: acct.id, amountKobo: 5_000_00, period: nextMonth, reference: "Cash 001" });
    await recordManualRepayment(SYSTEM, { loanId: acct.id, amountKobo: 6_000_00, period: nextMonth, reference: "Cash 002" });
    expect(await outstandingKobo(db, acct.id)).toBe(99_000_00);
    await expectCode(recordManualRepayment(SYSTEM, { loanId: acct.id, amountKobo: 99_000_01, period: nextMonth, reference: "Too much" }), "OVERPAYMENT");
    await expectCode(recordManualRepayment(SYSTEM, { loanId: acct.id, amountKobo: 1_00, period: nextMonth }), "VALIDATION"); // needs a reference

    const last = await recordManualRepayment(SYSTEM, { loanId: acct.id, amountKobo: 99_000_00, period: nextMonth, reference: "Payoff" });
    expect((await getLoanAccountByApplication(A.app.id))!.status).toBe("completed");
    await expectCode(recordManualRepayment(SYSTEM, { loanId: acct.id, amountKobo: 1_00, period: nextMonth, reference: "x" }), "LOAN_CLOSED");

    await reverseLoanTransaction(SYSTEM, last.id, "Cheque bounced");
    const again = (await getLoanAccountByApplication(A.app.id))!;
    expect(again.status).toBe("active");
    expect(again.position.owedKobo).toBe(99_000_00);
    expect((await getApplicationDetail(A.app.id))!.events.map((e) => e.e.kind)).toEqual(expect.arrayContaining(["completed", "reopened"]));
  });

  it("splits a payroll deduction: loan instalment first, the rest to savings", async () => {
    const b = (await getLoanAccountByApplication(B.app.id))!;
    const a = (await getLoanAccountByApplication(A.app.id))!;
    const before = await getSavingsBalance(B.member.id);
    const file = await buildKadunaPayrollFile({
      monthLabel: formatPeriod(nextMonth),
      rows: [
        { employmentNo: "EMP1000002", amount: 20000 }, // B: 11,000 to loan, 9,000 to savings
        { employmentNo: "EMP1000001", amount: 5000 }, // A: all 5,000 to loan (less than the instalment)
      ],
    });
    const id = await uploadBatch(SYSTEM, { period: nextMonth, fileName: "payroll.xlsx", bytes: file });
    await commitBatch(SYSTEM, id, { count: 2, totalKobo: 25_000_00 });

    expect(await outstandingKobo(db, b.id)).toBe(110_000_00 - 11_000_00);
    expect(await getSavingsBalance(B.member.id)).toBe(before + 9_000_00);
    expect(await outstandingKobo(db, a.id)).toBe(99_000_00 - 5_000_00);
    const rows = await db.select().from(importRows).where(eq(importRows.batchId, id));
    expect(rows.find((r) => r.employmentNo === "EMP1000002")!.allocation).toEqual([
      { ledger: "loan", loanId: b.id, amountKobo: 11_000_00 },
      { ledger: "savings", amountKobo: 9_000_00 },
    ]);
    // Everything in the file is accounted for, split across the two ledgers.
    const s = (await getBatchSummary(id))!;
    expect(s.batch.postedTotalKobo).toBe(25_000_00);

    // A second file for the same month is flagged, even for A whose whole amount went to the loan.
    const second = await uploadBatch(SYSTEM, {
      period: nextMonth,
      fileName: "again.xlsx",
      bytes: await buildKadunaPayrollFile({ monthLabel: formatPeriod(nextMonth), rows: [{ employmentNo: "EMP1000001", amount: 5000 }] }),
    });
    expect((await getBatchSummary(second))!.errorsByCode.map((e) => e.code)).toEqual(["ALREADY_POSTED"]);
  });

  it("doesn't take loan repayments before the first repayment month", async () => {
    const m = await createMember(SYSTEM, { fullName: "Early Payroll", employeeNo: "EMP1000009", dateJoined: "2021-01-01" });
    const before = await getSavingsBalance(m.id);
    const id = await uploadBatch(SYSTEM, {
      period: thisMonth,
      fileName: "this-month.xlsx",
      bytes: await buildKadunaPayrollFile({ monthLabel: formatPeriod(thisMonth), rows: [{ employmentNo: "EMP1000002", amount: 20000 }, { employmentNo: "EMP1000009", amount: 1000 }] }),
    });
    await commitBatch(SYSTEM, id, { count: 2, totalKobo: 21_000_00 });
    // B's loan starts next month, so this month's deduction is all savings.
    const rows = await db.select().from(importRows).where(eq(importRows.batchId, id));
    expect(rows.find((r) => r.employmentNo === "EMP1000002")!.allocation).toEqual([{ ledger: "savings", amountKobo: 20_000_00 }]);
    expect(await getSavingsBalance(m.id)).toBe(before + 1_000_00);
  });

  it("posts repayments from an uploaded sheet, flagging bad rows", async () => {
    const b = (await getLoanAccountByApplication(B.app.id))!;
    const owed = await outstandingKobo(db, b.id);
    const tpl = await buildRepaymentTemplate();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl.content as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    let n = ws.rowCount;
    ws.eachRow((row) => {
      if (row.getCell(1).value === b.id) {
        row.getCell(7).value = 2000;
        row.getCell(8).value = nextMonth;
        row.getCell(9).value = today;
        row.getCell(10).value = "Transfer 77";
      }
    });
    ws.getRow(++n).values = [b.id, null, null, null, null, null, 1500, nextMonth, today, "Cash 2"]; // second payment, same loan & month
    ws.getRow(++n).values = [b.id, null, null, null, null, null, 9_999_999, nextMonth, today, "Too much"];
    ws.getRow(++n).values = [99999, null, null, null, null, null, 100, nextMonth, today, "Unknown loan"];
    const id = await uploadRepayments(SYSTEM, "repayments.xlsx", Buffer.from(await wb.xlsx.writeBuffer()));
    const d = (await getRepaymentBatch(id))!;
    expect(d.ok).toEqual({ count: 2, totalKobo: 3_500_00 });
    expect(d.errors).toBe(2);
    await commitRepayments(SYSTEM, id, d.ok);
    expect(await outstandingKobo(db, b.id)).toBe(owed - 3_500_00);
    await expectCode(commitRepayments(SYSTEM, id, d.ok), "BATCH_CLOSED");
  });
});
