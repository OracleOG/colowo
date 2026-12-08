import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { listUsers } from "@/server/auth/users";
import { createStaffAction } from "./actions";
import { roleName } from "@/lib/role-options";
import { CreateStaffForm } from "./forms";

export const metadata = { title: "Users" };


export default async function UsersPage({ searchParams }: { searchParams: Promise<{ kind?: string; q?: string }> }) {
  await requirePermission("user.manage");
  const sp = await searchParams;
  const kind = sp.kind === "members" ? "members" : sp.kind === "all" ? "all" : "staff";
  const list = await listUsers({ kind, q: sp.q });
  const now = new Date();
  return (
    <>
      <PageHeader title="Users" subtitle="Who can sign in, and what each person can do." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <form className="mb-3 flex flex-wrap gap-2">
            <select name="kind" defaultValue={kind} className="input w-auto">
              <option value="staff">Staff logins</option>
              <option value="members">Member logins</option>
              <option value="all">All logins</option>
            </select>
            <input name="q" defaultValue={sp.q} placeholder="Name, email or member no." className="input max-w-xs" />
            <button className="btn-secondary">Show</button>
          </form>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Name</th><th>Login</th><th>Roles</th><th>Status</th><th>Last sign-in</th></tr></thead>
              <tbody>
                {list.map((u) => {
                  const locked = u.lockedUntil && u.lockedUntil > now;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td><Link href={`/users/${u.id}`} className="text-brand-700 hover:underline">{u.displayName}</Link></td>
                      <td className="font-mono text-xs">{u.login}</td>
                      <td className="text-sm">{u.roles.map(roleName).join(", ")}</td>
                      <td className="text-sm">
                        {!u.isActive ? <span className="text-slate-400">Deactivated</span> : locked ? <span className="text-red-700">Locked</span> : u.mustChangePassword ? <span className="text-amber-700">Not signed in yet</span> : "Active"}
                      </td>
                      <td className="text-xs whitespace-nowrap text-slate-500">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "—"}</td>
                    </tr>
                  );
                })}
                {!list.length && <tr><td colSpan={5} className="py-8 text-center text-slate-500">No logins found.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">Member logins are created from each member&apos;s page (Member login).</p>
        </div>
        <section className="card h-fit">
          <h2 className="mb-3 font-semibold">Add a staff login</h2>
          <CreateStaffForm action={createStaffAction} />
        </section>
      </div>
    </>
  );
}
