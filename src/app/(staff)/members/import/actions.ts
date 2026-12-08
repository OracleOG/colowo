"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actorFor, requirePermission } from "@/server/auth/session";
import { DomainError } from "@/server/errors";
import { cancelMemberImport, commitMembers, uploadMembers } from "@/server/member-import";

export type ImportState = { error?: string; success?: string };

export async function uploadMembersAction(_: ImportState, form: FormData): Promise<ImportState> {
  const user = await requirePermission("member.manage");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the filled-in member sheet." };
  let id: number;
  try {
    id = await uploadMembers(await actorFor(user), file.name, Buffer.from(await file.arrayBuffer()));
  } catch (e) {
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
  revalidatePath("/members/import");
  redirect(`/members/import/${id}`);
}

export async function commitMembersAction(batchId: number, _: ImportState, form: FormData): Promise<ImportState> {
  const user = await requirePermission("member.manage");
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  const includeWarnings = form.get("includeWarnings") === "on";
  try {
    const r = await commitMembers(await actorFor(user), batchId, {
      includeWarnings,
      expectedCount: Number(form.get(includeWarnings ? "countWithWarnings" : "countOk")),
    });
    revalidatePath(`/members/import/${batchId}`);
    revalidatePath("/members");
    return { success: `${r.created} members added.` };
  } catch (e) {
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
}

export async function cancelMembersAction(batchId: number) {
  const user = await requirePermission("member.manage");
  await cancelMemberImport(await actorFor(user), batchId);
  revalidatePath(`/members/import/${batchId}`);
}
