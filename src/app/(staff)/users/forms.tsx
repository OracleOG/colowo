"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui";
import { ROLE_OPTIONS } from "@/lib/role-options";
import type { UserState } from "./actions";

type Action = (prev: UserState, form: FormData) => Promise<UserState>;


function RoleChecks({ selected }: { selected: string[] }) {
  return (
    <fieldset className="space-y-2">
      <legend className="label">Roles</legend>
      {ROLE_OPTIONS.map((r) => (
        <label key={r.code} className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="roles" value={r.code} defaultChecked={selected.includes(r.code)} className="mt-0.5" />
          <span><span className="font-medium">{r.name}</span> <span className="text-slate-500">— {r.hint}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

export function CreateStaffForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3" key={state.at ?? 0}>
      {state.error && <Alert>{state.error}</Alert>}
      {state.success && <Alert kind="success">{state.success} <a className="underline" href={`/users/${state.createdId}`}>Open</a></Alert>}
      {state.tempPassword && <TempPasswordNotice password={state.tempPassword} />}
      <div>
        <label className="label" htmlFor="displayName">Name</label>
        <input id="displayName" name="displayName" className="input" required />
      </div>
      <div>
        <label className="label" htmlFor="login">Email (their login)</label>
        <input id="login" name="login" type="email" className="input" required />
      </div>
      <RoleChecks selected={[]} />
      <button className="btn-primary" disabled={pending}>{pending ? "Creating…" : "Create login"}</button>
      <p className="text-xs text-slate-500">A temporary password is generated; they must change it the first time they sign in.</p>
    </form>
  );
}

export function RolesForm({ action, selected }: { action: Action; selected: string[] }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3" key={state.at ?? 0}>
      {state.error && <Alert>{state.error}</Alert>}
      {state.success && <Alert kind="success">{state.success}</Alert>}
      <RoleChecks selected={selected} />
      <button className="btn-secondary" disabled={pending}>{pending ? "Saving…" : "Save roles"}</button>
    </form>
  );
}

export function TempPasswordNotice({ password }: { password: string }) {
  return (
    <Alert kind="warning">
      <p>Temporary password (shown once — give it to the person privately):</p>
      <p className="mt-1 font-mono text-lg tracking-wider">{password}</p>
      <p className="mt-1 text-xs">They must choose their own password when they first sign in.</p>
    </Alert>
  );
}

export function ResetPasswordForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      {state.error && <Alert>{state.error}</Alert>}
      {state.tempPassword && <TempPasswordNotice password={state.tempPassword} />}
      <button className="btn-secondary" disabled={pending}>{pending ? "Resetting…" : "Reset password"}</button>
      <p className="text-xs text-slate-500">Also unlocks the account if it was locked after wrong passwords.</p>
    </form>
  );
}

export function ActiveForm({ action, active }: { action: Action; active: boolean }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2">
      {state.error && <Alert>{state.error}</Alert>}
      {state.success && <Alert kind="success">{state.success}</Alert>}
      <button className={active ? "btn-danger" : "btn-secondary"} disabled={pending}>
        {active ? "Deactivate login" : "Reactivate login"}
      </button>
    </form>
  );
}
