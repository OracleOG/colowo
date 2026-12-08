/** User accounts, passwords and login checks (framework-independent, testable). */
import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { members, rolePermissions, roles, userRoles, users, type User } from "@/db/schema";
import type { Permission } from "@/lib/permissions";
import { writeAudit, type Actor } from "../audit";
import { DomainError, isUniqueViolation } from "../errors";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
export const MIN_PASSWORD_LENGTH = 8;

export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export function assertPasswordStrength(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new DomainError(
      "WEAK_PASSWORD",
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
      "password",
    );
  }
}

// Compared against for unknown users so they take as long as a wrong password.
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hash("colowo-timing-guard", 12));

export type LoginResult =
  | { ok: true; userId: number; mustChangePassword: boolean }
  | { ok: false; reason: "invalid" | "locked" };

export async function attemptLogin(login: string, password: string, ip?: string | null): Promise<LoginResult> {
  const [user] = await db.select().from(users).where(eq(users.login, normalizeLogin(login)));
  if (!user || !user.isActive) {
    await bcrypt.compare(password, await getDummyHash());
    return { ok: false, reason: "invalid" };
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) return { ok: false, reason: "locked" };

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    const failed = user.failedLoginCount + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await db
      .update(users)
      .set({
        failedLoginCount: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil,
      })
      .where(eq(users.id, user.id));
    if (lock) {
      await writeAudit(db, { userId: null, ip }, {
        action: "user.locked",
        entityType: "user",
        entityId: user.id,
        after: { lockedForMinutes: LOCK_MINUTES },
      });
    }
    return { ok: false, reason: lock ? "locked" : "invalid" };
  }

  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, user.id));
  return { ok: true, userId: user.id, mustChangePassword: user.mustChangePassword };
}

export type SessionUser = Pick<
  User,
  "id" | "login" | "displayName" | "memberId" | "mustChangePassword"
> & { permissions: Set<Permission>; roles: string[] };

export async function loadSessionUser(userId: number): Promise<SessionUser | null> {
  const [user] = await db
    .select({
      id: users.id,
      login: users.login,
      displayName: users.displayName,
      memberId: users.memberId,
      mustChangePassword: users.mustChangePassword,
    })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isActive, true)));
  if (!user) return null;

  const rows = await db
    .select({ role: roles.code, perm: rolePermissions.permissionCode })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(eq(userRoles.userId, userId));

  return {
    ...user,
    roles: [...new Set(rows.map((r) => r.role))],
    permissions: new Set(rows.flatMap((r) => (r.perm ? [r.perm as Permission] : []))),
  };
}

export async function changePassword(actor: Actor, userId: number, current: string, next: string) {
  assertPasswordStrength(next);
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !(await bcrypt.compare(current, user.passwordHash))) {
    throw new DomainError("WRONG_PASSWORD", "Your current password is incorrect.", "current");
  }
  if (current === next) {
    throw new DomainError("WEAK_PASSWORD", "Choose a password different from the current one.", "password");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash: await hashPassword(next), mustChangePassword: false })
      .where(eq(users.id, userId));
    await writeAudit(tx, actor, { action: "user.password_change", entityType: "user", entityId: userId });
  });
}

/** Create a login. Members log in with their member number. */
export async function createUser(
  actor: Actor,
  input: {
    login: string;
    displayName: string;
    password: string;
    roleCodes: string[];
    memberId?: number | null;
    mustChangePassword?: boolean;
  },
  tx?: DbOrTx,
): Promise<User> {
  assertPasswordStrength(input.password);
  const run = async (t: DbOrTx) => {
    const roleRows = await t.select().from(roles).where(inArray(roles.code, input.roleCodes));
    if (roleRows.length !== input.roleCodes.length) {
      throw new DomainError("UNKNOWN_ROLE", "One or more roles do not exist.");
    }
    const [user] = await t
      .insert(users)
      .values({
        login: normalizeLogin(input.login),
        displayName: input.displayName,
        passwordHash: await hashPassword(input.password),
        memberId: input.memberId ?? null,
        mustChangePassword: input.mustChangePassword ?? true,
      })
      .returning();
    await t.insert(userRoles).values(roleRows.map((r) => ({ userId: user.id, roleId: r.id })));
    await writeAudit(t, actor, {
      action: "user.create",
      entityType: "user",
      entityId: user.id,
      after: { login: user.login, roles: input.roleCodes, memberId: user.memberId },
    });
    return user;
  };
  try {
    return tx ? await run(tx) : await db.transaction(run);
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new DomainError("LOGIN_TAKEN", "A login already exists for that email or member.");
    }
    throw err;
  }
}

/** Give a member a login (member number + temporary password). */
export async function createMemberLogin(actor: Actor, memberId: number, tempPassword: string) {
  const [m] = await db.select().from(members).where(eq(members.id, memberId));
  if (!m) throw new DomainError("NOT_FOUND", "Member not found.");
  return createUser(actor, {
    login: m.memberNo,
    displayName: m.fullName,
    password: tempPassword,
    roleCodes: ["member"],
    memberId,
    mustChangePassword: true,
  });
}

export async function memberHasLogin(memberId: number): Promise<boolean> {
  const r = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${users} where ${users.memberId} = ${memberId}`,
  );
  return r.rows[0].n > 0;
}

/* ---------------------------- user management (admin) ---------------------------- */

/** Roles that can be given to staff logins (a member login gets "member" automatically). */
export const STAFF_ROLE_CODES = ["admin", "finance_officer", "loan_officer", "loan_approver", "viewer"] as const;

/** A temporary password that's easy to read out or type: no 0/O, 1/l/I. */
export function generateTempPassword(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

async function rolesOf(t: DbOrTx, userId: number): Promise<string[]> {
  const r = await t.select({ code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, userId));
  return r.map((x) => x.code);
}

/** Refuse a change that would leave nobody able to administer Colowo. */
async function assertAnotherActiveAdmin(t: DbOrTx, exceptUserId: number) {
  const r = await t.execute<{ n: number }>(sql`
    select count(*)::int as n from ${users} u
    join ${userRoles} ur on ur.user_id = u.id join ${roles} r on r.id = ur.role_id
    where r.code = 'admin' and u.is_active and u.id <> ${exceptUserId}`);
  if (r.rows[0].n === 0) throw new DomainError("LAST_ADMIN", "This is the only active admin. Make someone else an admin first.");
}

export async function createStaffUser(actor: Actor, input: { login: string; displayName: string; roleCodes: string[]; password: string }) {
  const login = normalizeLogin(input.login);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login)) throw new DomainError("VALIDATION", "Staff log in with an email address.", "login");
  if (input.displayName.trim().length < 2) throw new DomainError("VALIDATION", "Enter the person's name.", "displayName");
  const codes = input.roleCodes.filter((c) => (STAFF_ROLE_CODES as readonly string[]).includes(c));
  if (!codes.length) throw new DomainError("VALIDATION", "Choose at least one role.", "roles");
  return createUser(actor, { login, displayName: input.displayName.trim(), password: input.password, roleCodes: codes, mustChangePassword: true });
}

export async function setUserRoles(actor: Actor, userId: number, roleCodes: string[]) {
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!u) throw new DomainError("NOT_FOUND", "User not found.");
    const staff = roleCodes.filter((c) => (STAFF_ROLE_CODES as readonly string[]).includes(c));
    const next = u.memberId ? [...new Set(["member", ...staff])] : staff;
    if (!next.length) throw new DomainError("VALIDATION", "A staff login needs at least one role. Deactivate it instead.", "roles");
    const before = await rolesOf(tx, userId);
    if (before.includes("admin") && !next.includes("admin")) {
      if (actor.userId === userId) throw new DomainError("OWN_ADMIN", "You can't remove your own admin role.");
      await assertAnotherActiveAdmin(tx, userId);
    }
    const roleRows = await tx.select().from(roles).where(inArray(roles.code, next));
    await tx.delete(userRoles).where(eq(userRoles.userId, userId));
    await tx.insert(userRoles).values(roleRows.map((r) => ({ userId, roleId: r.id })));
    await writeAudit(tx, actor, { action: "user.roles", entityType: "user", entityId: userId, before: { roles: before }, after: { roles: next } });
  });
}

export async function setUserActive(actor: Actor, userId: number, active: boolean) {
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!u) throw new DomainError("NOT_FOUND", "User not found.");
    if (u.isActive === active) return;
    if (!active) {
      if (actor.userId === userId) throw new DomainError("OWN_ACCOUNT", "You can't deactivate your own login.");
      if ((await rolesOf(tx, userId)).includes("admin")) await assertAnotherActiveAdmin(tx, userId);
    }
    await tx.update(users).set({ isActive: active }).where(eq(users.id, userId));
    await writeAudit(tx, actor, { action: active ? "user.activate" : "user.deactivate", entityType: "user", entityId: userId });
  });
}

/** Set a temporary password (the person must change it at next sign-in) and unlock the account. */
export async function resetPassword(actor: Actor, userId: number, tempPassword: string) {
  assertPasswordStrength(tempPassword);
  await db.transaction(async (tx) => {
    const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!u) throw new DomainError("NOT_FOUND", "User not found.");
    await tx
      .update(users)
      .set({ passwordHash: await hashPassword(tempPassword), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null })
      .where(eq(users.id, userId));
    await writeAudit(tx, actor, { action: "user.password_reset", entityType: "user", entityId: userId });
  });
}

export async function listUsers(opts: { kind?: "staff" | "members" | "all"; q?: string } = {}) {
  const rows = await db
    .select({
      user: users,
      memberNo: members.memberNo,
      roles: sql<string[]>`coalesce(array_agg(${roles.code} order by ${roles.code}) filter (where ${roles.code} is not null), '{}')`,
    })
    .from(users)
    .leftJoin(members, eq(members.id, users.memberId))
    .leftJoin(userRoles, eq(userRoles.userId, users.id))
    .leftJoin(roles, eq(roles.id, userRoles.roleId))
    .groupBy(users.id, members.memberNo)
    .orderBy(users.displayName);
  const q = opts.q?.trim().toLowerCase();
  return rows
    .map((r) => ({ ...r.user, memberNo: r.memberNo, roles: r.roles, isStaff: r.roles.some((c) => c !== "member") }))
    .filter((u) => (opts.kind === "staff" ? u.isStaff : opts.kind === "members" ? !u.isStaff : true))
    .filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.login.includes(q) || (u.memberNo ?? "").toLowerCase().includes(q));
}

export async function getUserByMember(memberId: number) {
  const [u] = await db.select().from(users).where(eq(users.memberId, memberId));
  return u ?? null;
}
