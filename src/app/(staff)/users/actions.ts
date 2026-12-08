"use server";

import { revalidatePath } from "next/cache";
import { actorFor, requirePermission } from "@/server/auth/session";
import { createStaffUser, generateTempPassword, resetPassword, setUserActive, setUserRoles } from "@/server/auth/users";
import { DomainError } from "@/server/errors";

export type UserState = { error?: string; success?: string; tempPassword?: string; createdId?: number; at?: number };

function fail(e: unknown): UserState {
  if (e instanceof DomainError) return { error: e.message };
  throw e;
}

export async function createStaffAction(_: UserState, form: FormData): Promise<UserState> {
  const user = await requirePermission("user.manage");
  const temp = generateTempPassword();
  try {
    const u = await createStaffUser(await actorFor(user), {
      login: String(form.get("login") ?? ""),
      displayName: String(form.get("displayName") ?? ""),
      roleCodes: form.getAll("roles").map(String),
      password: temp,
    });
    revalidatePath("/users");
    // Shown once on the page; never put in a URL (it would sit in browser history).
    return { success: `Login created for ${u.displayName} (${u.login}).`, tempPassword: temp, createdId: u.id, at: Date.now() };
  } catch (e) {
    return fail(e);
  }
}

export async function setRolesAction(userId: number, _: UserState, form: FormData): Promise<UserState> {
  const user = await requirePermission("user.manage");
  try {
    await setUserRoles(await actorFor(user), userId, form.getAll("roles").map(String));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/users/${userId}`);
  revalidatePath("/users");
  return { success: "Roles saved. They apply from the person's next page load.", at: Date.now() };
}

export async function resetPasswordAction(userId: number, _: UserState): Promise<UserState> {
  const user = await requirePermission("user.manage");
  const temp = generateTempPassword();
  try {
    await resetPassword(await actorFor(user), userId, temp);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/users/${userId}`);
  return { tempPassword: temp, at: Date.now() };
}

export async function setActiveAction(userId: number, active: boolean, _: UserState): Promise<UserState> {
  const user = await requirePermission("user.manage");
  try {
    await setUserActive(await actorFor(user), userId, active);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/users/${userId}`);
  revalidatePath("/users");
  return { success: active ? "Login reactivated." : "Login deactivated. They can no longer sign in.", at: Date.now() };
}
