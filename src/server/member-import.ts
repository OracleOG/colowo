/**
 * Bulk member upload: download the template, fill one row per member, upload,
 * review the problems, then create everyone in one step. Every row goes through
 * the same checks as adding a member by hand (createMember).
 */
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { memberImportBatches, memberImportRows, members, storedFiles, users } from "@/db/schema";
import { nameKey, normalizeEmployeeNo, normalizePhone } from "@/lib/normalize";
import { writeAudit, type Actor } from "./audit";
import { DomainError } from "./errors";
import { cellDate, cellText, findHeaderRow } from "./excel";
import { createMember, memberInputSchema, type MemberInput } from "./members";

const COLUMNS: { key: keyof MemberInput; header: string; labels: string[]; width: number; note: string }[] = [
  { key: "fullName", header: "Full name", labels: ["FULL NAME", "NAME"], width: 30, note: "Required. Surname first is fine, e.g. AHMADU Asabe Dodo" },
  { key: "employeeNo", header: "Employment number", labels: ["EMPLOYMENT NUMBER", "EMPLOYMENT NO", "EMPLOYEE NUMBER"], width: 18, note: "As on the bank's payroll file, e.g. EMP0013145" },
  { key: "verificationNo", header: "Verification number", labels: ["VERIFICATION NUMBER", "VERIFICATION NO"], width: 18, note: "From the bank's payroll file" },
  { key: "fileNo", header: "File number", labels: ["FILE NUMBER", "FILE NO"], width: 16, note: "From the old general deduction record, e.g. SP/956" },
  { key: "dateJoined", header: "Date joined", labels: ["DATE JOINED"], width: 13, note: "Required. 15/03/2021 or 2021-03-15" },
  { key: "phone", header: "Phone", labels: ["PHONE", "PHONE NUMBER"], width: 16, note: "e.g. 0803 123 4567" },
  { key: "email", header: "Email", labels: ["EMAIL", "EMAIL ADDRESS"], width: 26, note: "" },
  { key: "bankName", header: "Bank", labels: ["BANK", "BANK NAME"], width: 16, note: "For loan payouts" },
  { key: "accountNumber", header: "Account number", labels: ["ACCOUNT NUMBER", "ACCOUNT NO"], width: 15, note: "10 digits" },
  { key: "accountName", header: "Account name", labels: ["ACCOUNT NAME"], width: 26, note: "" },
  { key: "legacyRef", header: "Old workbook reference", labels: ["OLD WORKBOOK REFERENCE", "SHEET NAME", "LEGACY REF"], width: 22, note: "e.g. the member's sheet name in the personal account workbook" },
  { key: "notes", header: "Notes", labels: ["NOTES"], width: 24, note: "" },
];

export async function buildMemberTemplate() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Members");
  const head = ws.addRow(COLUMNS.map((c) => c.header));
  head.font = { bold: true };
  head.eachCell((c, i) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: i === 1 || i === 5 ? "FFFFF3C4" : "FFE2E8F0" } }));
  COLUMNS.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.width;
    // Keep leading zeros in numbers typed into these columns.
    if (["phone", "accountNumber", "verificationNo"].includes(c.key)) ws.getColumn(i + 1).numFmt = "@";
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const help = wb.addWorksheet("How to fill");
  help.addRow(["One row per member on the Members sheet. Yellow columns are required. Member numbers are issued by Colowo."]).font = { bold: true };
  help.addRow([]);
  help.addRow(["Column", "What to put"]).font = { bold: true };
  for (const c of COLUMNS) help.addRow([c.header, c.note]);
  help.getColumn(1).width = 24;
  help.getColumn(2).width = 70;
  return { fileName: "colowo-members-template.xlsx", content: Buffer.from(await wb.xlsx.writeBuffer()) };
}

/** Excel turns 08031234567 into 8031234567 and 0123456789 into 123456789; put the zero back. */
function restoreZero(key: keyof MemberInput, v: ExcelJS.CellValue, text: string | null): string | null {
  if (typeof v !== "number" || !text) return text;
  if (key === "phone" && /^[789]\d{9}$/.test(text)) return `0${text}`;
  if (key === "accountNumber" && /^\d{9}$/.test(text)) return `0${text}`;
  return text;
}

export async function uploadMembers(actor: Actor, fileName: string, bytes: Buffer): Promise<number> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new DomainError("FILE_UNREADABLE", "This file couldn't be read as an Excel workbook (.xlsx).");
  }
  const labels = Object.fromEntries(COLUMNS.map((c) => [c.key, c.labels]));
  let found: { ws: ExcelJS.Worksheet; head: NonNullable<ReturnType<typeof findHeaderRow>> } | null = null;
  for (const ws of wb.worksheets) {
    const head = findHeaderRow(ws, labels, ["fullName", "dateJoined"]);
    if (head) {
      found = { ws, head };
      break;
    }
  }
  if (!found) throw new DomainError("FILE_UNREADABLE", "Couldn't find the Full name and Date joined columns. Use the member template.");
  const { ws, head } = found;

  type Parsed = { rowNumber: number; values: Record<string, string | null>; status: "ok" | "warning" | "error"; message: string | null };
  const parsed: Parsed[] = [];
  for (let r = head.row + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const values: Record<string, string | null> = {};
    let any = false;
    for (const c of COLUMNS) {
      const col = head.cols[c.key];
      if (!col) {
        values[c.key] = null;
        continue;
      }
      const cell = row.getCell(col).value;
      if (c.key === "dateJoined") {
        const d = cellDate(cell);
        values[c.key] = d === "invalid" ? `invalid:${cellText(cell)}` : d;
      } else values[c.key] = restoreZero(c.key, cell, cellText(cell));
      if (values[c.key]) any = true;
    }
    if (any) parsed.push({ rowNumber: r, values, status: "ok", message: null });
  }
  if (!parsed.length) throw new DomainError("NOTHING_TO_POST", "The sheet has no member rows.");
  if (parsed.length > 5000) throw new DomainError("VALIDATION", "Upload at most 5,000 members at a time.");

  // Field checks — the same rules as the Add member form.
  for (const p of parsed) {
    if (p.values.dateJoined?.startsWith("invalid:")) {
      p.status = "error";
      p.message = `Date joined "${p.values.dateJoined.slice(8)}" isn't a date (use 15/03/2021 or 2021-03-15).`;
      continue;
    }
    const res = memberInputSchema.safeParse(p.values);
    if (!res.success) {
      const fe = z.flattenError(res.error).fieldErrors as Record<string, string[] | undefined>;
      p.status = "error";
      p.message = Object.entries(fe)
        .map(([k, v]) => `${COLUMNS.find((c) => c.key === k)?.header ?? k}: ${v?.[0]}`)
        .join("; ");
    }
  }

  // Duplicates inside the file and against the register.
  const empCount = new Map<string, number>();
  for (const p of parsed) {
    const e = normalizeEmployeeNo(p.values.employeeNo);
    if (e) empCount.set(e, (empCount.get(e) ?? 0) + 1);
  }
  const emps = [...empCount.keys()];
  const existing = emps.length
    ? await db
        .select({ employeeNo: members.employeeNo, memberNo: members.memberNo, fullName: members.fullName })
        .from(members)
        .where(and(inArray(members.employeeNo, emps), inArray(members.status, ["active", "suspended"])))
    : [];
  const existingByEmp = new Map(existing.map((m) => [m.employeeNo!, m]));
  const people = await db.select({ fullName: members.fullName, phone: members.phone, memberNo: members.memberNo }).from(members).where(ne(members.status, "exited"));
  const byNamePhone = new Map(people.filter((m) => m.phone).map((m) => [`${nameKey(m.fullName)}|${m.phone}`, m.memberNo]));
  const seenNamePhone = new Map<string, number>();
  for (const p of parsed) {
    if (p.status === "error") continue;
    const e = normalizeEmployeeNo(p.values.employeeNo);
    if (e && (empCount.get(e) ?? 0) > 1) {
      p.status = "error";
      p.message = `Employment number ${e} appears ${empCount.get(e)} times in this sheet.`;
      continue;
    }
    const clash = e ? existingByEmp.get(e) : undefined;
    if (clash) {
      p.status = "error";
      p.message = `Already registered: ${clash.fullName} (${clash.memberNo}) has employment number ${e}.`;
      continue;
    }
    const phone = normalizePhone(p.values.phone ?? null);
    if (phone) {
      const k = `${nameKey(p.values.fullName ?? "")}|${phone}`;
      const other = byNamePhone.get(k);
      if (other) {
        p.status = "warning";
        p.message = `Same name and phone as ${other} already in the register.`;
      } else if (seenNamePhone.has(k)) {
        p.status = "warning";
        p.message = `Same name and phone as row ${seenNamePhone.get(k)} of this sheet.`;
      } else seenNamePhone.set(k, p.rowNumber);
    }
  }

  return db.transaction(async (tx) => {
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
    const [batch] = await tx.insert(memberImportBatches).values({ fileId: file.id, fileName, uploadedBy: actor.userId }).returning();
    for (let i = 0; i < parsed.length; i += 500) {
      await tx.insert(memberImportRows).values(parsed.slice(i, i + 500).map((p) => ({ batchId: batch.id, ...p })));
    }
    await writeAudit(tx, actor, {
      action: "member_import.upload",
      entityType: "member_import",
      entityId: batch.id,
      after: { fileName, rows: parsed.length, errors: parsed.filter((p) => p.status === "error").length },
    });
    return batch.id;
  });
}

/** Create the members. Rows with problems are never imported; rows with warnings only if asked. */
export async function commitMembers(actor: Actor, batchId: number, opts: { includeWarnings: boolean; expectedCount: number }) {
  return db.transaction(async (tx) => {
    const [b] = await tx.select().from(memberImportBatches).where(eq(memberImportBatches.id, batchId)).for("update");
    if (!b) throw new DomainError("NOT_FOUND", "Upload not found.");
    if (b.status !== "in_review") throw new DomainError("BATCH_CLOSED", `This upload is already ${b.status}.`);
    const statuses = opts.includeWarnings ? (["ok", "warning"] as const) : (["ok"] as const);
    const rows = await tx
      .select()
      .from(memberImportRows)
      .where(and(eq(memberImportRows.batchId, batchId), inArray(memberImportRows.status, [...statuses])))
      .orderBy(asc(memberImportRows.rowNumber));
    if (rows.length !== opts.expectedCount) throw new DomainError("STALE", "The numbers changed; review again.");
    if (!rows.length) throw new DomainError("NOTHING_TO_POST", "No rows are ready to import.");
    for (const r of rows) {
      try {
        const m = await createMember(actor, r.values as MemberInput, { allowDuplicate: true, tx });
        await tx.update(memberImportRows).set({ memberId: m.id }).where(eq(memberImportRows.id, r.id));
      } catch (e) {
        if (e instanceof DomainError) throw new DomainError(e.code, `Row ${r.rowNumber}: ${e.message} Nothing was imported; fix the sheet and upload again.`);
        throw e;
      }
    }
    await tx.update(memberImportBatches).set({ status: "committed", createdCount: rows.length, committedBy: actor.userId, committedAt: new Date() }).where(eq(memberImportBatches.id, batchId));
    await writeAudit(tx, actor, { action: "member_import.commit", entityType: "member_import", entityId: batchId, after: { created: rows.length } });
    return { created: rows.length };
  });
}

export async function cancelMemberImport(actor: Actor, batchId: number) {
  await db.transaction(async (tx) => {
    const [b] = await tx.select().from(memberImportBatches).where(eq(memberImportBatches.id, batchId)).for("update");
    if (!b || b.status !== "in_review") throw new DomainError("BATCH_CLOSED", "Only uploads in review can be cancelled.");
    await tx.update(memberImportBatches).set({ status: "cancelled" }).where(eq(memberImportBatches.id, batchId));
    await writeAudit(tx, actor, { action: "member_import.cancel", entityType: "member_import", entityId: batchId });
  });
}

export async function getMemberImport(batchId: number) {
  const [batch] = await db.select().from(memberImportBatches).where(eq(memberImportBatches.id, batchId));
  if (!batch) return null;
  const rows = await db
    .select({ row: memberImportRows, memberNo: members.memberNo })
    .from(memberImportRows)
    .leftJoin(members, eq(members.id, memberImportRows.memberId))
    .where(eq(memberImportRows.batchId, batchId))
    .orderBy(asc(memberImportRows.rowNumber));
  const count = (s: string) => rows.filter((r) => r.row.status === s).length;
  return { batch, rows, counts: { total: rows.length, ok: count("ok"), warning: count("warning"), error: count("error") } };
}

export async function listMemberImports() {
  return db
    .select({ batch: memberImportBatches, uploadedByName: users.displayName, rows: sql<number>`(select count(*)::int from member_import_rows r where r.batch_id = ${memberImportBatches.id})` })
    .from(memberImportBatches)
    .leftJoin(users, eq(users.id, memberImportBatches.uploadedBy))
    .orderBy(desc(memberImportBatches.id))
    .limit(50);
}
