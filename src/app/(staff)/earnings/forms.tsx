"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui";
import { formatKobo } from "@/lib/format";
import type { EarningsState } from "./actions";

type Action = (prev: EarningsState, form: FormData) => Promise<EarningsState>;

export function PrepareForm({ action, years, defaultYear }: { action: Action; years: number[]; defaultYear: number }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      {state.error && <div className="sm:col-span-2"><Alert>{state.error}</Alert></div>}
      <div>
        <label className="label" htmlFor="year">Year</label>
        <select id="year" name="year" defaultValue={defaultYear} className="input">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="pct">Payout (% of computed earnings)</label>
        <input id="pct" name="payoutPercent" inputMode="decimal" placeholder="e.g. 50" className="input" required />
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="label">How it is paid</legend>
        <div className="space-y-1 text-sm">
          <label className="flex items-start gap-2"><input type="radio" name="method" value="pay_out" defaultChecked className="mt-1" /> Paid out to members (cash/transfer) — savings unchanged; download the list to pay from</label>
          <label className="flex items-start gap-2"><input type="radio" name="method" value="credit_savings" className="mt-1" /> Credited to members&apos; savings</label>
        </div>
      </fieldset>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="note">Note (e.g. AGM resolution)</label>
        <input id="note" name="note" className="input" />
      </div>
      <div className="sm:col-span-2">
        <button className="btn-primary" disabled={pending}>{pending ? "Working it out…" : "Prepare draft"}</button>
        <p className="mt-1 text-xs text-slate-500">Nothing is paid or shown to members until the draft is posted.</p>
      </div>
    </form>
  );
}

export function PostForm({ action, count, totalKobo, method }: { action: Action; count: number; totalKobo: number; method: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      {state.error && <Alert>{state.error}</Alert>}
      <p className="text-sm">
        Post {formatKobo(totalKobo)} to {count} members{method === "credit_savings" ? ", credited to their savings now" : " (to be paid out)"}. Members will see it on their account.
      </p>
      <input type="hidden" name="count" value={count} />
      <input type="hidden" name="totalKobo" value={totalKobo} />
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" className="mt-0.5" /> I confirm this matches what the cooperative approved.</label>
      <button className="btn-primary" disabled={pending}>{pending ? "Posting…" : "Post payout"}</button>
    </form>
  );
}

export function ReverseForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <details>
      <summary className="cursor-pointer text-sm text-slate-600 hover:underline">Reverse this payout</summary>
      <form action={formAction} className="mt-2 flex flex-wrap gap-2">
        {state.error && <Alert>{state.error}</Alert>}
        <input name="reason" placeholder="Reason" className="input max-w-xs" required />
        <button className="btn-danger" disabled={pending}>Reverse</button>
      </form>
    </details>
  );
}
