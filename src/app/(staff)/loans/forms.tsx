"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui";
import { formatKobo } from "@/lib/format";
import type { StaffLoanState } from "./actions";

type Action = (prev: StaffLoanState, form: FormData) => Promise<StaffLoanState>;

function Msg({ s }: { s: StaffLoanState }) {
  return (
    <>
      {s.error && <Alert>{s.error}</Alert>}
      {s.success && <Alert kind="success">{s.success}</Alert>}
      {!!s.problems?.length && (
        <Alert kind="warning">
          <ul className="list-disc pl-4">{s.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </Alert>
      )}
    </>
  );
}

export function CreatePayoutForm({ action, schemes, waiting }: { action: Action; schemes: { id: number; name: string }[]; waiting: number }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <Msg s={state} />
      <p className="text-sm text-slate-600">{waiting} accepted loan{waiting === 1 ? "" : "s"} waiting to be paid out.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="p-name">Name</label>
          <input id="p-name" name="name" className="input" placeholder="e.g. December loans — first batch" />
        </div>
        <div>
          <label className="label" htmlFor="p-scheme">Which loans</label>
          <select id="p-scheme" name="schemeId" className="input">
            <option value="all">All accepted loans</option>
            {schemes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      </div>
      <button className="btn-primary" disabled={pending || waiting === 0}>{pending ? "Creating…" : "Create payout list"}</button>
    </form>
  );
}

export function PayoutRowForm({ action, amountNaira, paidOn, reference, today }: { action: Action; amountNaira: string; paidOn: string; reference: string; today: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <details>
      <summary className="cursor-pointer text-xs text-brand-700 hover:underline">Mark paid</summary>
      <form action={formAction} className="mt-2 w-56 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2">
        <input name="amount" defaultValue={amountNaira} placeholder="Amount paid (₦)" className="input py-1 text-xs" />
        <input name="paidOn" type="date" defaultValue={paidOn || today} max={today} className="input py-1 text-xs" />
        <input name="reference" defaultValue={reference} placeholder="Transfer reference" className="input py-1 text-xs" />
        <p className="text-xs text-slate-500">Clear the amount to mark it unpaid.</p>
        <button className="btn-secondary px-2 py-1 text-xs" disabled={pending}>Save</button>
        {state.error && <p className="text-xs text-red-700">{state.error}</p>}
      </form>
    </details>
  );
}

export function UploadForm({ action, label, help }: { action: Action; label: string; help?: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2" key={state.at ?? 0}>
      <Msg s={state} />
      <label className="label" htmlFor="u-file">{label}</label>
      <input
        id="u-file"
        name="file"
        type="file"
        accept=".xlsx"
        required
        className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-slate-200"
      />
      {help && <p className="text-xs text-slate-500">{help}</p>}
      <button className="btn-secondary" disabled={pending}>{pending ? "Reading…" : "Upload"}</button>
    </form>
  );
}

export function ConfirmCommitForm({ action, count, totalKobo, sentence, button }: { action: Action; count: number; totalKobo: number; sentence: string; button: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  if (state.success) return <Alert kind="success">{state.success}</Alert>;
  return (
    <form action={formAction} className="space-y-3">
      <Msg s={state} />
      <p className="text-sm">{sentence.replace("{count}", String(count)).replace("{total}", formatKobo(totalKobo))}</p>
      <input type="hidden" name="count" value={count} />
      <input type="hidden" name="totalKobo" value={totalKobo} />
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" className="mt-0.5" /> I confirm these figures.</label>
      <button className="btn-primary" disabled={pending || count === 0}>{pending ? "Saving…" : button}</button>
    </form>
  );
}

export function ManualRepaymentForm({ action, defaultPeriod, today, instalmentNaira }: { action: Action; defaultPeriod: string; today: string; instalmentNaira: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2" key={state.at ?? 0}>
      <div className="sm:col-span-2"><Msg s={state} /></div>
      <div>
        <label className="label" htmlFor="r-amount">Amount (₦)</label>
        <input id="r-amount" name="amount" inputMode="decimal" defaultValue={instalmentNaira} className="input" required />
      </div>
      <div>
        <label className="label" htmlFor="r-period">Month it&apos;s for</label>
        <input id="r-period" name="period" type="month" defaultValue={defaultPeriod} className="input" required />
      </div>
      <div>
        <label className="label" htmlFor="r-date">Date received</label>
        <input id="r-date" name="txnDate" type="date" defaultValue={today} max={today} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="r-ref">Receipt / transfer reference</label>
        <input id="r-ref" name="reference" className="input" required />
      </div>
      <div className="sm:col-span-2">
        <button className="btn-secondary" disabled={pending}>{pending ? "Saving…" : "Record repayment"}</button>
        <p className="mt-1 text-xs text-slate-500">A member can make several repayments in the same month; record each one.</p>
      </div>
    </form>
  );
}

export function ReverseLoanTxnForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  if (state.success) return <span className="text-xs text-emerald-700">{state.success}</span>;
  return (
    <details>
      <summary className="cursor-pointer text-xs text-slate-500 hover:underline">Reverse</summary>
      <form action={formAction} className="mt-1 flex w-56 flex-col gap-1">
        <input name="reason" placeholder="Reason" className="input py-1 text-xs" required />
        <button className="btn-danger px-2 py-1 text-xs" disabled={pending}>Reverse</button>
        {state.error && <span className="text-xs text-red-700">{state.error}</span>}
      </form>
    </details>
  );
}
