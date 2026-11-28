/**
 * Payouts (docs/LOANS.md §3). Approval is not payment:
 *   1. create a payout list from accepted loans
 *   2. download it as Excel, pay the members, fill in Amount paid / Date paid / Reference
 *   3. upload it back (or mark single rows paid on screen) → rows are checked
 *   4. commit → each paid row opens a loan account and starts repayments
 * Rows left unpaid stay "accepted" and can go into a later list.
 */
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import {
  loanApplications,
  loanOffers,
  loanSchemes,
  members,
  payoutBatches,
  payoutRows,
  storedFiles,
  users,
  type PayoutRow,
} from "@/db/schema";
import { formatKobo, todayLagos } from "@/lib/format";
import { parseAmountToKobo } from "@/lib/money";
import { formatPeriod } from "@/lib/period";
import { writeAudit, type Actor } from "../audit";
import { DomainError } from "../errors";
import { cellAmount, cellDate, cellText, findHeaderRow } from "../excel";
import { openLoanAccount } from "./ledger";

const NAIRA = '"₦"#,##0.00';

/* ---------------------------- create ---------------------------- */

/** Accepted applications not already sitting in an open payout list. */
export async function payableApplications(schemeId?: number | null) {
  const conds = [
    eq(loanApplications.status, "accepted"),
    sql`not exists (select 1 from payout_rows r join payout_batches b on b.id = r.batch_id
          where r.application_id = ${loanApplications.id} and b.status = 'open')`,
  ];
  if (schemeId) conds.push(eq(loanApplications.schemeId, schemeId));
  return db
    .select({ app: loanApplications, memberNo: members.memberNo, memberName: members.fullName, schemeName: loanSchemes.name })
    .from(loanApplications)
    .innerJoin(members, eq(members.id, loanApplications.memberId))
    .leftJoin(loanSchemes, eq(loanSchemes.id, loanApplications.schemeId))
    .where(and(...conds))
    .orderBy(asc(loanApplications.id));
}

export async function createPayoutBatch(actor: Actor, input: { name: string; schemeId?: number | null }) {
  const name = input.name.trim() || `Payout list ${todayLagos()}`;
  return db.transaction(async (tx) => {
    // Serialise list creation so the same loan can't land in two open lists.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('payout-create'))`);
    const apps = await payableApplications(input.schemeId);
    if (!apps.length) throw new DomainError("NOTHING_TO_PAY", "There are no accepted loans waiting for payout.");
    const [batch] = await tx.insert(payoutBatches).values({ name, schemeId: input.schemeId ?? null, createdBy: actor.userId }).returning();
    for (const { app } of apps) {
      const [offer] = await tx
        .select()
        .from(loanOffers)
        .where(and(eq(loanOffers.applicationId, app.id), eq(loanOffers.response, "accepted")))
        .orderBy(desc(loanOffers.version))
        .limit(1);
      await tx.insert(payoutRows).values({ batchId: batch.id, applicationId: app.id, offerId: offer.id, approvedKobo: offer.amountKobo });
    }
    await writeAudit(tx, actor, { action: "payout.create", entityType: "payout_batch", entityId: batch.id, after: { name, loans: apps.length } });
    return batch;
  });
}

/* ---------------------------- rows ---------------------------- */

type RowUpdate = { amountRaw: string | number | null; paidOn: string | null | "invalid"; reference: string | null };

function checkRow(row: PayoutRow, u: RowUpdate): Partial<PayoutRow> {
  if (u.amountRaw === null || u.amountRaw === "") {
    return { amountPaidKobo: null, paidOn: null, reference: u.reference, status: "unpaid", message: null };
  }
  const a = parseAmountToKobo(u.amountRaw);
  const base = { reference: u.reference, paidOn: u.paidOn === "invalid" ? null : u.paidOn };
  if (!a.ok) return { ...base, amountPaidKobo: null, status: "error", message: "Amount paid isn't a valid number." };
  if (a.kobo !== row.approvedKobo) {
    return { ...base, amountPaidKobo: a.kobo, status: "error", message: `Amount paid (${formatKobo(a.kobo)}) differs from the approved ${formatKobo(row.approvedKobo)}.` };
  }
  if (u.paidOn === null) return { ...base, amountPaidKobo: a.kobo, status: "error", message: "Enter the date it was paid." };
  if (u.paidOn === "invalid") return { ...base, amountPaidKobo: a.kobo, status: "error", message: "Date paid isn't a valid date (use 28/11/2026 or 2026-11-28)." };
  if (u.paidOn > todayLagos()) return { ...base, amountPaidKobo: a.kobo, status: "error", message: "Date paid is in the future." };
  return { ...base, amountPaidKobo: a.kobo, status: "ready", message: null };
}

async function lockOpenBatch(tx: DbOrTx, batchId: number) {
  const [b] = await tx.select().from(payoutBatches).where(eq(payoutBatches.id, batchId)).for("update");
  if (!b) throw new DomainError("NOT_FOUND", "Payout list not found.");
  if (b.status !== "open") throw new DomainError("BATCH_CLOSED", `This payout list is ${b.status}.`);
  return b;
}

/** Mark one loan as paid (or clear it) on screen. */
export async function setPayoutRow(actor: Actor, rowId: number, input: { amount: string; paidOn: string; reference: string }) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(payoutRows).where(eq(payoutRows.id, rowId)).for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Row not found.");
    await lockOpenBatch(tx, row.batchId);
    const upd = checkRow(row, { amountRaw: input.amount.trim() || null, paidOn: input.paidOn || null, reference: input.reference.trim() || null });
    await tx.update(payoutRows).set(upd).where(eq(payoutRows.id, rowId));
    await writeAudit(tx, actor, { action: "payout.row_set", entityType: "payout_row", entityId: rowId, after: upd });
  });
}

/** Read the filled-in sheet back. Rows are matched by the "Payout ID" column. */
export async function applyPayoutUpload(actor: Actor, batchId: number, fileName: string, bytes: Buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new DomainError("FILE_UNREADABLE", "This file couldn't be read as an Excel workbook (.xlsx).");
  }
  const labels = {
    id: ["PAYOUT ID"],
    amount: ["AMOUNT PAID", "AMOUNT PAID N"],
    date: ["DATE PAID"],
    reference: ["PAYMENT REFERENCE", "REFERENCE"],
  };
  let found: { ws: ExcelJS.Worksheet; head: NonNullable<ReturnType<typeof findHeaderRow>> } | null = null;
  for (const ws of wb.worksheets) {
    const head = findHeaderRow(ws, labels, ["id", "amount", "date"]);
    if (head) {
      found = { ws, head };
      break;
    }
  }
  if (!found) throw new DomainError("FILE_UNREADABLE", "Couldn't find the Payout ID / Amount paid / Date paid columns. Upload the sheet downloaded from this payout list.");
  const { ws, head } = found;

  return db.transaction(async (tx) => {
    await lockOpenBatch(tx, batchId);
    const rows = await tx.select().from(payoutRows).where(eq(payoutRows.batchId, batchId));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const seen = new Set<number>();
    const problems: string[] = [];
    let updated = 0;
    for (let r = head.row + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const idText = cellText(row.getCell(head.cols.id).value);
      if (!idText) continue;
      const id = Number(idText);
      const target = byId.get(id);
      if (!target) {
        problems.push(`Row ${r}: Payout ID ${idText} isn't in this list.`);
        continue;
      }
      if (seen.has(id)) {
        problems.push(`Row ${r}: Payout ID ${id} appears twice; the first was used.`);
        continue;
      }
      seen.add(id);
      const upd = checkRow(target, {
        amountRaw: cellAmount(row.getCell(head.cols.amount).value),
        paidOn: cellDate(row.getCell(head.cols.date).value),
        reference: head.cols.reference ? cellText(row.getCell(head.cols.reference).value) : null,
      });
      await tx.update(payoutRows).set(upd).where(eq(payoutRows.id, id));
      updated++;
    }
    const [file] = await tx
      .insert(storedFiles)
      .values({
        sha256: createHash("sha256").update(bytes).digest("hex"),
        fileName,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        sizeBytes: bytes.length,
        content: bytes,
        uploadedBy: actor.userId,
      })
      .returning({ id: storedFiles.id });
    await tx.update(payoutBatches).set({ uploadedFileId: file.id }).where(eq(payoutBatches.id, batchId));
    await writeAudit(tx, actor, { action: "payout.upload", entityType: "payout_batch", entityId: batchId, after: { fileName, rowsRead: updated, problems } });
    return { updated, problems };
  });
}

/* ---------------------------- commit / cancel ---------------------------- */

export async function commitPayoutBatch(actor: Actor, batchId: number, expected: { count: number; totalKobo: number }) {
  return db.transaction(async (tx) => {
    await lockOpenBatch(tx, batchId);
    const rows = await tx.select().from(payoutRows).where(eq(payoutRows.batchId, batchId)).orderBy(asc(payoutRows.id));
    const ready = rows.filter((r) => r.status === "ready");
    const total = ready.reduce((s, r) => s + r.amountPaidKobo!, 0);
    if (ready.length !== expected.count || total !== expected.totalKobo) {
      throw new DomainError("STALE", "The numbers changed since you reviewed them. Please check and confirm again.");
    }
    if (!ready.length) throw new DomainError("NOTHING_TO_POST", "No rows are marked as paid yet.");
    for (const r of ready) {
      const [offer] = await tx.select().from(loanOffers).where(eq(loanOffers.id, r.offerId));
      const [m] = await tx
        .select({ status: members.status, name: members.fullName })
        .from(loanApplications)
        .innerJoin(members, eq(members.id, loanApplications.memberId))
        .where(eq(loanApplications.id, r.applicationId));
      if (m.status !== "active") throw new DomainError("MEMBER_NOT_ACTIVE", `${m.name} is no longer an active member. Remove their payment before committing.`);
      await openLoanAccount(tx, actor, { applicationId: r.applicationId, offer, paidOn: r.paidOn!, reference: r.reference, payoutRowId: r.id });
      await tx.update(payoutRows).set({ status: "paid" }).where(eq(payoutRows.id, r.id));
    }
    await tx.update(payoutBatches).set({ status: "committed", committedBy: actor.userId, committedAt: new Date() }).where(eq(payoutBatches.id, batchId));
    await writeAudit(tx, actor, {
      action: "payout.commit",
      entityType: "payout_batch",
      entityId: batchId,
      after: { paid: ready.length, totalKobo: total, notPaid: rows.length - ready.length },
    });
    return { count: ready.length, totalKobo: total };
  });
}

export async function cancelPayoutBatch(actor: Actor, batchId: number) {
  await db.transaction(async (tx) => {
    await lockOpenBatch(tx, batchId);
    await tx.update(payoutBatches).set({ status: "cancelled" }).where(eq(payoutBatches.id, batchId));
    await writeAudit(tx, actor, { action: "payout.cancel", entityType: "payout_batch", entityId: batchId });
  });
}

/* ---------------------------- queries & export ---------------------------- */

export async function listPayoutBatches() {
  return db
    .select({
      batch: payoutBatches,
      createdByName: users.displayName,
      rows: sql<number>`count(${payoutRows.id})::int`,
      totalKobo: sql<string>`coalesce(sum(${payoutRows.approvedKobo}), 0)`,
      paid: sql<number>`count(*) filter (where ${payoutRows.status} = 'paid')::int`,
    })
    .from(payoutBatches)
    .leftJoin(users, eq(users.id, payoutBatches.createdBy))
    .leftJoin(payoutRows, eq(payoutRows.batchId, payoutBatches.id))
    .groupBy(payoutBatches.id, users.displayName)
    .orderBy(desc(payoutBatches.id));
}

export async function getPayoutBatch(batchId: number) {
  const [batch] = await db.select().from(payoutBatches).where(eq(payoutBatches.id, batchId));
  if (!batch) return null;
  const rows = await db
    .select({
      row: payoutRows,
      offer: loanOffers,
      app: loanApplications,
      member: {
        id: members.id,
        memberNo: members.memberNo,
        fullName: members.fullName,
        employeeNo: members.employeeNo,
        bankName: members.bankName,
        accountNumber: members.accountNumber,
        accountName: members.accountName,
        status: members.status,
      },
      schemeName: loanSchemes.name,
    })
    .from(payoutRows)
    .innerJoin(loanOffers, eq(loanOffers.id, payoutRows.offerId))
    .innerJoin(loanApplications, eq(loanApplications.id, payoutRows.applicationId))
    .innerJoin(members, eq(members.id, loanApplications.memberId))
    .leftJoin(loanSchemes, eq(loanSchemes.id, loanApplications.schemeId))
    .where(eq(payoutRows.batchId, batchId))
    .orderBy(asc(payoutRows.id));
  const sum = (st: PayoutRow["status"][]) => rows.filter((r) => st.includes(r.row.status));
  const ready = sum(["ready"]);
  return {
    batch,
    rows,
    counts: { total: rows.length, unpaid: sum(["unpaid"]).length, ready: ready.length, error: sum(["error"]).length, paid: sum(["paid"]).length },
    totals: {
      approved: rows.reduce((s, r) => s + r.row.approvedKobo, 0),
      ready: ready.reduce((s, r) => s + (r.row.amountPaidKobo ?? 0), 0),
      paid: sum(["paid"]).reduce((s, r) => s + (r.row.amountPaidKobo ?? 0), 0),
    },
  };
}

/** The payout sheet: print it, pay from it, fill in the last three columns, upload it back. */
export async function buildPayoutSheet(batchId: number) {
  const d = await getPayoutBatch(batchId);
  if (!d) return null;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Colowo";
  const ws = wb.addWorksheet("Payout list", { pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1 } });
  ws.addRow([`${d.batch.name} — payout list #${d.batch.id}`]).font = { bold: true, size: 14 };
  ws.addRow([`Fill in Amount paid, Date paid and Payment reference for each loan paid, then upload this file back. Leave a row blank if it wasn't paid. Don't change the Payout ID column.`]);
  ws.addRow([]);
  const header = ws.addRow([
    "Payout ID", "Member no.", "Name", "Employment no.", "Bank", "Account no.", "Account name", "Loan",
    "Approved (₦)", "Interest (₦)", "Total to repay (₦)", "Monthly (₦)", "Months", "First repayment",
    "Amount paid (₦)", "Date paid", "Payment reference",
  ]);
  header.font = { bold: true };
  header.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: i >= 15 ? "FFFFF3C4" : "FFE2E8F0" } };
    c.alignment = { wrapText: true, vertical: "middle" };
  });
  for (const r of d.rows) {
    const row = ws.addRow([
      r.row.id, r.member.memberNo, r.member.fullName, r.member.employeeNo, r.member.bankName, r.member.accountNumber, r.member.accountName,
      r.schemeName ?? `General — ${r.app.loanType}`,
      r.offer.amountKobo / 100, r.offer.interestKobo / 100, r.offer.totalKobo / 100, r.offer.instalmentKobo / 100, r.offer.tenureMonths,
      formatPeriod(r.offer.firstRepaymentPeriod),
      r.row.amountPaidKobo !== null ? r.row.amountPaidKobo / 100 : null, r.row.paidOn, r.row.reference,
    ]);
    for (const c of [9, 10, 11, 12, 15]) row.getCell(c).numFmt = NAIRA;
    row.getCell(6).numFmt = "@"; // keep leading zeros in account numbers
  }
  const totalRow = ws.addRow(["", "", "Total", "", "", "", "", "", d.totals.approved / 100]);
  totalRow.font = { bold: true };
  totalRow.getCell(9).numFmt = NAIRA;
  ws.columns.forEach((c, i) => (c.width = [10, 11, 26, 14, 14, 13, 22, 22, 13, 12, 14, 12, 8, 14, 14, 12, 20][i]));
  ws.views = [{ state: "frozen", ySplit: 4 }];
  return { fileName: `payout-list-${d.batch.id}.xlsx`, content: Buffer.from(await wb.xlsx.writeBuffer()) };
}
