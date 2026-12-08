import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/db";
import { SYSTEM } from "@/server/audit";
import { syncRolesAndPermissions } from "@/server/auth/roles";
import {
  attemptLogin,
  createStaffUser,
  generateTempPassword,
  listUsers,
  loadSessionUser,
  resetPassword,
  setUserActive,
  setUserRoles,
} from "@/server/auth/users";
import { db } from "@/db";
import { DomainError } from "@/server/errors";
import { buildMemberTemplate, cancelMemberImport, commitMembers, getMemberImport, uploadMembers } from "@/server/member-import";
import { createMember, searchMembers } from "@/server/members";
import { resetDb } from "./helpers";

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e) => e instanceof DomainError && e.code === code);
}

beforeAll(async () => {
  await resetDb();
  await db.transaction((tx) => syncRolesAndPermissions(tx));
});
afterAll(() => pool.end());

describe("user management", () => {
  let adminId: number, officerId: number;

  it("creates staff logins with roles and a temporary password", async () => {
    const pw = generateTempPassword();
    expect(pw).toMatch(/^[A-HJ-NP-Za-km-z2-9]{10}$/);
    const admin = await createStaffUser(SYSTEM, { login: "Chair@Coop.ng", displayName: "Chair", roleCodes: ["admin"], password: pw });
    adminId = admin.id;
    expect(admin.login).toBe("chair@coop.ng");
    expect(admin.mustChangePassword).toBe(true);
    const officer = await createStaffUser(SYSTEM, { login: "loans@coop.ng", displayName: "Loans", roleCodes: ["loan_officer", "member"], password: pw });
    officerId = officer.id;
    expect((await loadSessionUser(officerId))!.roles).toEqual(["loan_officer"]); // "member" isn't a staff role
    await expectCode(createStaffUser(SYSTEM, { login: "not-an-email", displayName: "X", roleCodes: ["viewer"], password: pw }), "VALIDATION");
    await expectCode(createStaffUser(SYSTEM, { login: "x@coop.ng", displayName: "X", roleCodes: [], password: pw }), "VALIDATION");
    expect((await listUsers({ kind: "staff" })).map((u) => u.login).sort()).toEqual(["chair@coop.ng", "loans@coop.ng"]);
  });

  it("changes roles but never removes the last admin or your own admin role", async () => {
    await setUserRoles(SYSTEM, officerId, ["loan_officer", "loan_approver"]);
    expect((await loadSessionUser(officerId))!.permissions.has("loan.approve")).toBe(true);
    await expectCode(setUserRoles({ userId: adminId }, adminId, ["viewer"]), "OWN_ADMIN");
    await expectCode(setUserRoles(SYSTEM, adminId, ["viewer"]), "LAST_ADMIN");
    await expectCode(setUserActive(SYSTEM, adminId, false), "LAST_ADMIN");
    await expectCode(setUserActive({ userId: officerId }, officerId, false), "OWN_ACCOUNT");
  });

  it("deactivated logins can't sign in; reactivating restores them", async () => {
    await resetPassword(SYSTEM, officerId, "TempPass99");
    expect((await attemptLogin("loans@coop.ng", "TempPass99")).ok).toBe(true);
    await setUserActive({ userId: adminId }, officerId, false);
    expect(await attemptLogin("loans@coop.ng", "TempPass99")).toEqual({ ok: false, reason: "invalid" });
    expect(await loadSessionUser(officerId)).toBeNull();
    await setUserActive({ userId: adminId }, officerId, true);
    expect((await attemptLogin("loans@coop.ng", "TempPass99")).ok).toBe(true);
  });

  it("resets a forgotten password and unlocks the account", async () => {
    for (let i = 0; i < 5; i++) await attemptLogin("loans@coop.ng", "wrong-one");
    expect(await attemptLogin("loans@coop.ng", "TempPass99")).toEqual({ ok: false, reason: "locked" });
    await resetPassword({ userId: adminId }, officerId, "NewTemp123");
    expect(await attemptLogin("loans@coop.ng", "NewTemp123")).toMatchObject({ ok: true, mustChangePassword: true });
    await expectCode(resetPassword(SYSTEM, officerId, "short"), "WEAK_PASSWORD");
  });
});

describe("bulk member upload", () => {
  async function sheet(rows: (string | number | Date | null)[][]) {
    const t = await buildMemberTemplate();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(t.content as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Members")!;
    rows.forEach((r, i) => r.forEach((v, j) => (ws.getRow(i + 2).getCell(j + 1).value = v)));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  // Columns: name, employment, verification, file no, date joined, phone, email, bank, account no, account name, ref, notes
  const row = (name: string, emp: string | null, joined: string | Date, extra: Partial<Record<"phone" | "acct", string | number>> = {}) =>
    [name, emp, null, null, joined, extra.phone ?? null, null, extra.acct ? "First Bank" : null, extra.acct ?? null, null, null, null];

  it("checks every row, then creates members in sheet order", async () => {
    await createMember(SYSTEM, { fullName: "Existing Person", employeeNo: "EMP7000001", phone: "08031112222", dateJoined: "2020-01-01" });
    const id = await uploadMembers(
      SYSTEM,
      "members.xlsx",
      await sheet([
        row("Amina Bello", "EMP7000010", "15/03/2021", { phone: 8035550001, acct: 123456789 }), // Excel ate the zeros
        row("Bola Ade", "EMP7000011", new Date(Date.UTC(2022, 0, 10)) as unknown as string),
        row("Chika Obi", "EMP7000001", "2021-01-01"), // already registered
        row("Dupe One", "EMP7000012", "2021-01-01"),
        row("Dupe Two", "EMP7000012", "2021-01-01"), // same employment number twice
        row("No Date", "EMP7000013", "someday"),
        row("Existing Person", null, "2021-05-05", { phone: "0803 111 2222" }), // looks like a duplicate → warning
        row("X", "EMP7000014", "2021-01-01"), // name too short
      ]),
    );
    const d = (await getMemberImport(id))!;
    expect(d.counts).toEqual({ total: 8, ok: 2, warning: 1, error: 5 });
    const msg = (n: string) => d.rows.find((r) => r.row.values.fullName === n)!.row;
    expect(msg("Chika Obi").message).toMatch(/Already registered/);
    expect(msg("Dupe One").message).toMatch(/appears 2 times/);
    expect(msg("No Date").message).toMatch(/isn't a date/);
    expect(msg("X").message).toMatch(/Full name/);
    expect(msg("Amina Bello").values).toMatchObject({ phone: "08035550001", accountNumber: "0123456789", dateJoined: "2021-03-15" });
    expect(msg("Bola Ade").values.dateJoined).toBe("2022-01-10");

    await expectCode(commitMembers(SYSTEM, id, { includeWarnings: false, expectedCount: 3 }), "STALE");
    const r = await commitMembers(SYSTEM, id, { includeWarnings: false, expectedCount: 2 });
    expect(r.created).toBe(2);
    const created = (await getMemberImport(id))!.rows.filter((x) => x.memberNo).map((x) => [x.row.values.fullName, x.memberNo]);
    expect(created.map((c) => c[0])).toEqual(["Amina Bello", "Bola Ade"]);
    expect((await searchMembers({ q: "Amina Bello", status: "all" })).rows[0]).toMatchObject({ phone: "+2348035550001", accountNumber: "0123456789" });
    await expectCode(commitMembers(SYSTEM, id, { includeWarnings: false, expectedCount: 2 }), "BATCH_CLOSED");
  });

  it("can include warning rows, and can be cancelled", async () => {
    const id = await uploadMembers(SYSTEM, "more.xlsx", await sheet([row("Existing Person", null, "2021-05-05", { phone: "08031112222" })]));
    expect((await getMemberImport(id))!.counts.warning).toBe(1);
    await commitMembers(SYSTEM, id, { includeWarnings: true, expectedCount: 1 });
    const id2 = await uploadMembers(SYSTEM, "x.xlsx", await sheet([row("Fine Person", "EMP7000099", "2021-01-01")]));
    await cancelMemberImport(SYSTEM, id2);
    await expectCode(commitMembers(SYSTEM, id2, { includeWarnings: false, expectedCount: 1 }), "BATCH_CLOSED");
  });

  it("rejects files that aren't the template", async () => {
    await expectCode(uploadMembers(SYSTEM, "bad.xlsx", Buffer.from("nope")), "FILE_UNREADABLE");
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("x").addRow(["something", "else"]);
    await expectCode(uploadMembers(SYSTEM, "wrong.xlsx", Buffer.from(await wb.xlsx.writeBuffer())), "FILE_UNREADABLE");
  });
});
