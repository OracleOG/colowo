import Link from "next/link";
import { notFound } from "next/navigation";
import { AuditTable } from "@/components/audit-table";
import { PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { listAudit } from "@/server/audit-queries";
import { requirePermission } from "@/server/auth/session";
import { listUsers } from "@/server/auth/users";
import { resetPasswordAction, setActiveAction, setRolesAction } from "../actions";
import { ActiveForm, ResetPasswordForm, RolesForm } from "../forms";

export const metadata = { title: "User" };

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission("user.manage");
  const id = Number((await params).id);
  const u = (await listUsers({ kind: "all" })).find((x) => x.id === id);
  if (!u) notFound();
  const history = await listAudit({ entityType: "user", entityId: String(id), limit: 30 });
  const locked = u.lockedUntil && u.lockedUntil > new Date();
  return (
    <>
      <PageHeader
        title={u.displayName}
        subtitle={<span className="font-mono">{u.login}</span>}
        actions={<Link href="/users" className="btn-secondary">All users</Link>}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <h2 className="mb-3 font-semibold">Roles</h2>
          {u.memberId && (
            <p className="mb-3 text-sm text-slate-600">
              This is the login of member <Link href={`/members/${u.memberId}`} className="text-brand-700 underline">{u.memberNo}</Link>; they always keep access to their own account. Tick a role only if they also work for the cooperative.
            </p>
          )}
          <RolesForm action={setRolesAction.bind(null, id)} selected={u.roles} />
        </section>
        <div className="space-y-6">
          <section className="card text-sm">
            <h2 className="mb-2 font-semibold">Status</h2>
            <p>{!u.isActive ? "Deactivated — can't sign in." : locked ? `Locked after wrong passwords until ${formatDateTime(u.lockedUntil!)}.` : u.mustChangePassword ? "Hasn't set their own password yet." : "Active."}</p>
            <p className="mt-1 text-slate-500">Last sign-in: {u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "never"}</p>
            {me.id !== id && <div className="mt-3"><ActiveForm action={setActiveAction.bind(null, id, !u.isActive)} active={u.isActive} /></div>}
          </section>
          <section className="card">
            <h2 className="mb-2 font-semibold">Forgotten password</h2>
            <ResetPasswordForm action={resetPasswordAction.bind(null, id)} />
          </section>
        </div>
      </div>
      <section className="card mt-6">
        <h2 className="mb-3 font-semibold">History</h2>
        <AuditTable rows={history} showEntity={false} />
      </section>
    </>
  );
}
