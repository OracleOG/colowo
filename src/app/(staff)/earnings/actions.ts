"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actorFor, requireUser } from "@/server/auth/session";
import { deleteDraft, postRun, prepareRun, reverseRun, type DividendActor } from "@/server/dividends";
import { DomainError } from "@/server/errors";

export type EarningsState = { error?: string; success?: string };

async function actor(): Promise<DividendActor> {
  const user = await requireUser();
  return { ...(await actorFor(user)), permissions: user.permissions };
}
function fail(e: unknown): EarningsState {
  if (e instanceof DomainError) return { error: e.message };
  throw e;
}
function refresh(id?: number) {
  revalidatePath("/earnings");
  revalidatePath("/me");
  if (id) revalidatePath(`/earnings/${id}`);
}

export async function prepareAction(_: EarningsState, form: FormData): Promise<EarningsState> {
  let id: number;
  try {
    const run = await prepareRun(await actor(), {
      year: Number(form.get("year")),
      payoutPercent: String(form.get("payoutPercent") ?? ""),
      method: String(form.get("method")) as "pay_out" | "credit_savings",
      note: String(form.get("note") ?? ""),
    });
    id = run.id;
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  redirect(`/earnings/${id}`);
}

export async function postAction(runId: number, _: EarningsState, form: FormData): Promise<EarningsState> {
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  try {
    await postRun(await actor(), runId, { count: Number(form.get("count")), totalKobo: Number(form.get("totalKobo")) });
  } catch (e) {
    return fail(e);
  }
  refresh(runId);
  return { success: "Posted." };
}

export async function reverseAction(runId: number, _: EarningsState, form: FormData): Promise<EarningsState> {
  try {
    await reverseRun(await actor(), runId, String(form.get("reason") ?? ""));
  } catch (e) {
    return fail(e);
  }
  refresh(runId);
  return { success: "Reversed." };
}

export async function deleteDraftAction(runId: number) {
  await deleteDraft(await actor(), runId);
  refresh();
  redirect("/earnings");
}
