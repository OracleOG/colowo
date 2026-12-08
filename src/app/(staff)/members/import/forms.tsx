"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui";
import type { ImportState } from "./actions";

type Action = (prev: ImportState, form: FormData) => Promise<ImportState>;

export function UploadMembersForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2">
      {state.error && <Alert>{state.error}</Alert>}
      <label className="label" htmlFor="m-file">Filled-in member sheet (.xlsx)</label>
      <input id="m-file" name="file" type="file" accept=".xlsx" required className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-slate-200" />
      <button className="btn-primary" disabled={pending}>{pending ? "Checking…" : "Upload and check"}</button>
      <p className="text-xs text-slate-500">Nothing is added until you review and confirm.</p>
    </form>
  );
}

export function CommitMembersForm({ action, ok, warning }: { action: Action; ok: number; warning: number }) {
  const [state, formAction, pending] = useActionState(action, {});
  const [withWarnings, setWithWarnings] = useState(false);
  if (state.success) return <Alert kind="success">{state.success}</Alert>;
  const n = ok + (withWarnings ? warning : 0);
  return (
    <form action={formAction} className="space-y-3">
      {state.error && <Alert>{state.error}</Alert>}
      <input type="hidden" name="countOk" value={ok} />
      <input type="hidden" name="countWithWarnings" value={ok + warning} />
      {warning > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="includeWarnings" checked={withWarnings} onChange={(e) => setWithWarnings(e.target.checked)} className="mt-0.5" />
          Also add the {warning} row{warning === 1 ? "" : "s"} with warnings (I&apos;ve checked they are different people)
        </label>
      )}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" className="mt-0.5" /> Add {n} member{n === 1 ? "" : "s"}. Member numbers are issued in sheet order.</label>
      <button className="btn-primary" disabled={pending || n === 0}>{pending ? "Adding…" : `Add ${n} members`}</button>
    </form>
  );
}
