"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseAmountToKobo } from "@/lib/money";
import { actorFor, requirePermission } from "@/server/auth/session";
import { DomainError } from "@/server/errors";
import { recordManualRepayment, reverseLoanTransaction } from "@/server/loans/ledger";
import { applyPayoutUpload, cancelPayoutBatch, commitPayoutBatch, createPayoutBatch, setPayoutRow } from "@/server/loans/payouts";
import { cancelRepayments, commitRepayments, uploadRepayments } from "@/server/loans/repayment-upload";

export type StaffLoanState = { error?: string; success?: string; problems?: string[]; at?: number };

function fail(e: unknown): StaffLoanState {
  if (e instanceof DomainError) return { error: e.message };
  throw e;
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function refreshLoans(extra: string[] = []) {
  for (const p of ["/loans", "/loans/accounts", "/loans/payouts", "/loans/repayments", "/me", ...extra]) revalidatePath(p);
}

export async function createPayoutAction(_: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  let id: number;
  try {
    const scheme = str(form, "schemeId");
    const b = await createPayoutBatch(await actorFor(user), { name: str(form, "name"), schemeId: scheme && scheme !== "all" ? Number(scheme) : null });
    id = b.id;
  } catch (e) {
    return fail(e);
  }
  refreshLoans();
  redirect(`/loans/payouts/${id}`);
}

export async function setPayoutRowAction(batchId: number, rowId: number, _: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  try {
    await setPayoutRow(await actorFor(user), rowId, { amount: str(form, "amount"), paidOn: str(form, "paidOn"), reference: str(form, "reference") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/loans/payouts/${batchId}`);
  return { success: "Saved.", at: Date.now() };
}

export async function uploadPayoutAction(batchId: number, _: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the filled-in payout sheet." };
  try {
    const r = await applyPayoutUpload(await actorFor(user), batchId, file.name, Buffer.from(await file.arrayBuffer()));
    revalidatePath(`/loans/payouts/${batchId}`);
    return { success: `Read ${r.updated} rows from the sheet.`, problems: r.problems, at: Date.now() };
  } catch (e) {
    return fail(e);
  }
}

export async function commitPayoutAction(batchId: number, _: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm the payments." };
  try {
    await commitPayoutBatch(await actorFor(user), batchId, { count: Number(form.get("count")), totalKobo: Number(form.get("totalKobo")) });
  } catch (e) {
    return fail(e);
  }
  refreshLoans([`/loans/payouts/${batchId}`]);
  return { success: "Payouts recorded. The loans are now active and repayments will be tracked.", at: Date.now() };
}

export async function cancelPayoutAction(batchId: number) {
  const user = await requirePermission("loan.manage");
  await cancelPayoutBatch(await actorFor(user), batchId);
  refreshLoans([`/loans/payouts/${batchId}`]);
}

export async function uploadRepaymentsAction(_: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the filled-in repayment sheet." };
  let id: number;
  try {
    id = await uploadRepayments(await actorFor(user), file.name, Buffer.from(await file.arrayBuffer()));
  } catch (e) {
    return fail(e);
  }
  refreshLoans();
  redirect(`/loans/repayments/${id}`);
}

export async function commitRepaymentsAction(batchId: number, _: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  try {
    await commitRepayments(await actorFor(user), batchId, { count: Number(form.get("count")), totalKobo: Number(form.get("totalKobo")) });
  } catch (e) {
    return fail(e);
  }
  refreshLoans([`/loans/repayments/${batchId}`]);
  return { success: "Repayments posted.", at: Date.now() };
}

export async function cancelRepaymentsAction(batchId: number) {
  const user = await requirePermission("loan.manage");
  await cancelRepayments(await actorFor(user), batchId);
  refreshLoans([`/loans/repayments/${batchId}`]);
}

export async function manualRepaymentAction(applicationId: number, loanId: number, _: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("loan.manage");
  const amount = parseAmountToKobo(str(form, "amount"));
  if (!amount.ok) return { error: "Enter a valid amount." };
  try {
    await recordManualRepayment(await actorFor(user), {
      loanId,
      amountKobo: amount.kobo,
      period: str(form, "period"),
      txnDate: str(form, "txnDate") || undefined,
      reference: str(form, "reference"),
    });
  } catch (e) {
    return fail(e);
  }
  refreshLoans([`/loans/${applicationId}`, `/me/loans/${applicationId}`]);
  return { success: "Repayment recorded.", at: Date.now() };
}

export async function reverseLoanTxnAction(applicationId: number, txnId: number, _: StaffLoanState, form: FormData): Promise<StaffLoanState> {
  const user = await requirePermission("ledger.adjust");
  try {
    await reverseLoanTransaction(await actorFor(user), txnId, str(form, "reason"));
  } catch (e) {
    return fail(e);
  }
  refreshLoans([`/loans/${applicationId}`, `/me/loans/${applicationId}`]);
  return { success: "Reversed.", at: Date.now() };
}
