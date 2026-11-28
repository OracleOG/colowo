/**
 * Loan repayments by upload: for repayments outside payroll (cash, transfers),
 * or a separate loan file from the bank. Download the template (every active
 * loan listed), fill in what was paid, upload, review, commit.
 */
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { loanAccounts, members, repaymentBatches, repaymentRows, storedFiles, users } from "@/db/schema";
import { formatKobo, todayLagos } from "@/lib/format";
import { parseAmountToKobo } from "@/lib/money";
import { normalizeEmployeeNo } from "@/lib/normalize";
import { isPeriod, parsePeriodLabel, periodOf } from "@/lib/period";
import { writeAudit, type Actor } from "../audit";
import { DomainError, isUniqueViolation } from "../errors";
import { cellAmount, cellDate, cellText, findHeaderRow } from "../excel";
import { listLoanAccounts, outstandingKobo, postRepayment } from "./ledger";

const NAIRA = '"₦"#,##0.00';

export async function buildRepaymentTemplate() {
  const loans = await listLoanAccounts({ status: "active" });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Repayments");
  ws.addRow(["Loan repayments — fill in Amount paid, Month, Date paid and Reference for each repayment received, then upload."]).font = { bold: true };
  ws.addRow(["Leave Amount paid blank for loans with no repayment. For two payments on one loan, copy the row."]);
  ws.addRow([]);
  const h = ws.addRow(["Loan ID", "Member no.", "Name", "Employment no.", "Monthly (₦)", "Owed now (₦)", "Amount paid (₦)", "Month (YYYY-MM)", "Date paid", "Reference"]);
  h.font = { bold: true };
  h.eachCell((c, i) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: i >= 7 ? "FFFFF3C4" : "FFE2E8F0" } }));
  for (const l of loans) {
    const r = ws.addRow([l.id, l.memberNo, l.memberName, null, l.instalmentKobo / 100, l.position.owedKobo / 100, null, null, null, null]);
    r.getCell(5).numFmt = NAIRA;
    r.getCell(6).numFmt = NAIRA;
    r.getCell(7).numFmt = NAIRA;
    r.getCell(8).numFmt = "@";
  }
  ws.columns.forEach((c, i) => (c.width = [9, 12, 28, 15, 13, 14, 15, 15, 12, 20][i]));
  ws.views = [{ state: "frozen", ySplit: 4 }];
  return { fileName: `loan-repayments-template-${todayLagos()}.xlsx`, content: Buffer.from(await wb.xlsx.writeBuffer()) };
}

export async function uploadRepayments(actor: Actor, fileName: string, bytes: Buffer): Promise<number> {
  const hash = createHash("sha256").update(bytes).digest("hex");
  const [same] = await db
    .select({ id: repaymentBatches.id, status: repaymentBatches.status })
    .from(repaymentBatches)
    .where(and(eq(repaymentBatches.fileHash, hash), ne(repaymentBatches.status, "cancelled")));
  if (same) {
    throw new DomainError(same.status === "committed" ? "FILE_ALREADY_COMMITTED" : "FILE_IN_REVIEW", `This exact file was already uploaded (repayment upload #${same.id}).`, "file", { batchId: same.id });
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new DomainError("FILE_UNREADABLE", "This file couldn't be read as an Excel workbook (.xlsx).");
  }
  const labels = {
    loanId: ["LOAN ID", "LOAN"],
    memberNo: ["MEMBER NO", "MEMBER NUMBER"],
    employmentNo: ["EMPLOYMENT NO", "EMPLOYMENT NUMBER"],
    amount: ["AMOUNT PAID", "AMOUNT"],
    period: ["MONTH YYYYMM", "MONTH", "PERIOD"],
    date: ["DATE PAID", "DATE"],
    reference: ["REFERENCE", "PAYMENT REFERENCE"],
  };
  let found: { ws: ExcelJS.Worksheet; head: NonNullable<ReturnType<typeof findHeaderRow>> } | null = null;
  for (const ws of wb.worksheets) {
    const head = findHeaderRow(ws, labels, ["amount"]);
    if (head && (head.cols.loanId || head.cols.memberNo || head.cols.employmentNo)) {
      found = { ws, head };
      break;
    }
  }
  if (!found) throw new DomainError("FILE_UNREADABLE", "Couldn't find the Amount paid column and a Loan ID / Member no. column. Use the repayment template.");
  const { ws, head } = found;
  const get = (row: ExcelJS.Row, k: keyof typeof labels) => (head.cols[k] ? row.getCell(head.cols[k]).value : null);

  // Parse
  type Parsed = { rowNumber: number; raw: Record<string, string | null>; memberRef: string | null; loanRef: string | null; amountRaw: string | number | null; periodRaw: string | null; paidOn: string | null | "invalid"; reference: string | null };
  const parsed: Parsed[] = [];
  for (let r = head.row + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const amountRaw = cellAmount(get(row, "amount"));
    if (amountRaw === null || amountRaw === "") continue; // no repayment on this line
    const raw: Record<string, string | null> = {};
    for (const k of Object.keys(labels) as (keyof typeof labels)[]) raw[k] = cellText(get(row, k));
    parsed.push({
      rowNumber: r,
      raw,
      memberRef: raw.memberNo ?? raw.employmentNo,
      loanRef: raw.loanId,
      amountRaw,
      periodRaw: raw.period,
      paidOn: cellDate(get(row, "date")),
      reference: raw.reference,
    });
  }
  if (!parsed.length) throw new DomainError("NOTHING_TO_POST", "No rows have an amount filled in.");

  // Look-ups
  const memberRows = await db.select({ id: members.id, memberNo: members.memberNo, employeeNo: members.employeeNo }).from(members);
  const byMemberNo = new Map(memberRows.map((m) => [m.memberNo.toUpperCase(), m.id]));
  const byEmp = new Map(memberRows.filter((m) => m.employeeNo).map((m) => [normalizeEmployeeNo(m.employeeNo)!, m.id]));
  const active = await db.select().from(loanAccounts).where(eq(loanAccounts.status, "active"));
  const activeById = new Map(active.map((l) => [l.id, l]));
  const owedLeft = new Map<number, number>();
  for (const l of active) owedLeft.set(l.id, await outstandingKobo(db, l.id));

  const rows = parsed.map((p) => {
    const fail = (message: string, extra: object = {}) => ({ ...p, ...extra, status: "error" as const, message });
    const a = parseAmountToKobo(p.amountRaw);
    if (!a.ok || a.kobo <= 0) return fail("Amount paid isn't a valid amount above zero.");
    let loanId: number | null = p.loanRef ? Number(p.loanRef) : null;
    let memberId: number | null = null;
    if (p.memberRef) memberId = byMemberNo.get(p.memberRef.toUpperCase()) ?? byEmp.get(normalizeEmployeeNo(p.memberRef)!) ?? null;
    if (p.memberRef && !memberId) return fail(`No member found for "${p.memberRef}".`, { amountKobo: a.kobo });
    if (loanId !== null) {
      const l = activeById.get(loanId);
      if (!l) return fail(`Loan ${p.loanRef} isn't an active loan.`, { amountKobo: a.kobo, memberId });
      if (memberId && l.memberId !== memberId) return fail(`Loan ${loanId} doesn't belong to ${p.memberRef}.`, { amountKobo: a.kobo, memberId });
      memberId = l.memberId;
    } else if (memberId) {
      const mine = active.filter((l) => l.memberId === memberId);
      if (mine.length !== 1) return fail(mine.length ? "Member has more than one active loan; fill in the Loan ID." : "Member has no active loan.", { amountKobo: a.kobo, memberId });
      loanId = mine[0].id;
    } else return fail("Fill in the Loan ID or member number.");
    if (p.paidOn === "invalid") return fail("Date paid isn't a valid date.", { amountKobo: a.kobo, memberId, loanId });
    const paidOn = p.paidOn ?? todayLagos();
    if (paidOn > todayLagos()) return fail("Date paid is in the future.", { amountKobo: a.kobo, memberId, loanId });
    const period = p.periodRaw ? (isPeriod(p.periodRaw) ? p.periodRaw : parsePeriodLabel(p.periodRaw)) : periodOf(paidOn);
    if (!period) return fail(`Month "${p.periodRaw}" isn't valid; use YYYY-MM, e.g. 2026-11.`, { amountKobo: a.kobo, memberId, loanId });
    const left = owedLeft.get(loanId)!;
    if (a.kobo > left) return fail(`More than the ${formatKobo(left)} still owed on loan ${loanId}.`, { amountKobo: a.kobo, memberId, loanId, period, paidOn });
    owedLeft.set(loanId, left - a.kobo); // later rows in the file see what's left
    return { ...p, amountKobo: a.kobo, memberId, loanId, period, paidOn, status: "ok" as const, message: null };
  });

  return db.transaction(async (tx) => {
    const [file] = await tx
      .insert(storedFiles)
      .values({ sha256: hash, fileName, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: bytes.length, content: bytes, uploadedBy: actor.userId })
      .returning({ id: storedFiles.id });
    const [batch] = await tx.insert(repaymentBatches).values({ fileId: file.id, fileName, fileHash: hash, uploadedBy: actor.userId }).returning();
    await tx.insert(repaymentRows).values(
      rows.map((r) => {
        const x = r as typeof r & { amountKobo?: number; memberId?: number | null; loanId?: number | null; period?: string; paidOn?: string };
        return {
          batchId: batch.id,
          rowNumber: r.rowNumber,
          raw: r.raw,
          memberRef: r.memberRef,
          loanRef: r.loanRef,
          amountKobo: x.amountKobo ?? null,
          period: x.period ?? r.periodRaw,
          paidOn: typeof x.paidOn === "string" && x.paidOn !== "invalid" ? x.paidOn : null,
          reference: r.reference,
          memberId: x.memberId ?? null,
          loanId: x.loanId ?? null,
          status: r.status,
          message: r.message,
        };
      }),
    );
    await writeAudit(tx, actor, { action: "repayment_upload.upload", entityType: "repayment_batch", entityId: batch.id, after: { fileName, rows: rows.length, errors: rows.filter((r) => r.status === "error").length } });
    return batch.id;
  });
}

export async function commitRepayments(actor: Actor, batchId: number, expected: { count: number; totalKobo: number }) {
  try {
    return await db.transaction(async (tx) => {
      const [b] = await tx.select().from(repaymentBatches).where(eq(repaymentBatches.id, batchId)).for("update");
      if (!b) throw new DomainError("NOT_FOUND", "Upload not found.");
      if (b.status !== "in_review") throw new DomainError("BATCH_CLOSED", `This upload is already ${b.status}.`);
      const ok = await tx.select().from(repaymentRows).where(and(eq(repaymentRows.batchId, batchId), eq(repaymentRows.status, "ok"))).orderBy(asc(repaymentRows.rowNumber));
      const total = ok.reduce((s, r) => s + r.amountKobo!, 0);
      if (ok.length !== expected.count || total !== expected.totalKobo) throw new DomainError("STALE", "The numbers changed; review again.");
      if (!ok.length) throw new DomainError("NOTHING_TO_POST", "There are no valid rows to post.");
      for (const r of ok) {
        // postRepayment re-checks the balance at commit time (refuses overpayment).
        await postRepayment(tx, actor, {
          loanId: r.loanId!,
          amountKobo: r.amountKobo!,
          period: r.period!,
          txnDate: r.paidOn!,
          reference: r.reference,
          narration: "Repayment (uploaded sheet)",
          source: "upload",
          uploadRowId: r.id,
        });
        await tx.update(repaymentRows).set({ postedAt: new Date() }).where(eq(repaymentRows.id, r.id));
      }
      await tx.update(repaymentBatches).set({ status: "committed", committedBy: actor.userId, committedAt: new Date() }).where(eq(repaymentBatches.id, batchId));
      await writeAudit(tx, actor, { action: "repayment_upload.commit", entityType: "repayment_batch", entityId: batchId, after: { count: ok.length, totalKobo: total } });
      return { count: ok.length, totalKobo: total };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new DomainError("FILE_ALREADY_COMMITTED", "This exact file has already been committed.");
    throw err;
  }
}

export async function cancelRepayments(actor: Actor, batchId: number) {
  await db.transaction(async (tx) => {
    const [b] = await tx.select().from(repaymentBatches).where(eq(repaymentBatches.id, batchId)).for("update");
    if (!b || b.status !== "in_review") throw new DomainError("BATCH_CLOSED", "Only uploads in review can be cancelled.");
    await tx.update(repaymentBatches).set({ status: "cancelled" }).where(eq(repaymentBatches.id, batchId));
    await writeAudit(tx, actor, { action: "repayment_upload.cancel", entityType: "repayment_batch", entityId: batchId });
  });
}

export async function listRepaymentBatches() {
  return db
    .select({
      batch: repaymentBatches,
      uploadedByName: users.displayName,
      rows: sql<number>`count(${repaymentRows.id})::int`,
      errors: sql<number>`count(*) filter (where ${repaymentRows.status} = 'error')::int`,
      okTotal: sql<string>`coalesce(sum(${repaymentRows.amountKobo}) filter (where ${repaymentRows.status} = 'ok'), 0)`,
    })
    .from(repaymentBatches)
    .leftJoin(users, eq(users.id, repaymentBatches.uploadedBy))
    .leftJoin(repaymentRows, eq(repaymentRows.batchId, repaymentBatches.id))
    .groupBy(repaymentBatches.id, users.displayName)
    .orderBy(sql`${repaymentBatches.id} desc`)
    .limit(100);
}

export async function getRepaymentBatch(batchId: number) {
  const [batch] = await db.select().from(repaymentBatches).where(eq(repaymentBatches.id, batchId));
  if (!batch) return null;
  const rows = await db
    .select({ row: repaymentRows, memberNo: members.memberNo, memberName: members.fullName })
    .from(repaymentRows)
    .leftJoin(members, eq(members.id, repaymentRows.memberId))
    .where(eq(repaymentRows.batchId, batchId))
    .orderBy(asc(repaymentRows.rowNumber));
  const ok = rows.filter((r) => r.row.status === "ok");
  return {
    batch,
    rows,
    ok: { count: ok.length, totalKobo: ok.reduce((s, r) => s + (r.row.amountKobo ?? 0), 0) },
    errors: rows.filter((r) => r.row.status === "error").length,
  };
}

