import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { getMemberImport } from "@/server/member-import";
import { cancelMembersAction, commitMembersAction } from "../actions";
import { CommitMembersForm } from "../forms";

export const metadata = { title: "Member upload" };

const STATUS = { ok: ["Ready", "text-emerald-700"], warning: ["Check", "text-amber-700"], error: ["Problem", "text-red-700"] } as const;

export default async function MemberImportBatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string }> }) {
  await requirePermission("member.manage");
  const id = Number((await params).id);
  const d = await getMemberImport(id);
  if (!d) notFound();
  const show = (await searchParams).show ?? (d.counts.error + d.counts.warning > 0 ? "problems" : "all");
  const rows = show === "problems" ? d.rows.filter((r) => r.row.status !== "ok") : d.rows;
  const inReview = d.batch.status === "in_review";
  return (
    <>
      <PageHeader
        title={`Member upload #${id}`}
        subtitle={d.batch.fileName}
        actions={<Link href="/members/import" className="btn-secondary">All uploads</Link>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["Rows", d.counts.total, ""], ["Ready", d.counts.ok, "text-emerald-700"], ["Check (warnings)", d.counts.warning, "text-amber-700"], ["Problems", d.counts.error, "text-red-700"]].map(([k, v, tone]) => (
          <div key={k} className="card p-4">
            <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{k}</div>
            <div className={`mt-1 text-xl font-semibold ${tone}`}>{v}</div>
          </div>
        ))}
      </div>
      {inReview ? (
        <section className="card mb-6 max-w-2xl">
          {d.counts.error > 0 && <p className="mb-3 text-sm text-red-700">{d.counts.error} row(s) have problems and won&apos;t be added. Fix them in the sheet and upload just those rows again later.</p>}
          <CommitMembersForm action={commitMembersAction.bind(null, id)} ok={d.counts.ok} warning={d.counts.warning} />
          <form action={cancelMembersAction.bind(null, id)} className="mt-4 border-t border-slate-100 pt-3"><button className="text-sm text-slate-500 hover:underline">Cancel this upload</button></form>
        </section>
      ) : (
        <div className="mb-4"><Alert kind={d.batch.status === "committed" ? "success" : "warning"}>{d.batch.status === "committed" ? `${d.batch.createdCount} members added.` : "Cancelled — nobody was added."}</Alert></div>
      )}
      <nav className="mb-2 flex gap-3 text-sm">
        <Link href="?show=problems" className={show === "problems" ? "font-medium text-brand-700" : "text-slate-600"}>Problems and warnings ({d.counts.error + d.counts.warning})</Link>
        <Link href="?show=all" className={show === "all" ? "font-medium text-brand-700" : "text-slate-600"}>All rows ({d.counts.total})</Link>
      </nav>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Row</th><th>Name</th><th>Employment no.</th><th>Joined</th><th>Phone</th><th>Result</th></tr></thead>
          <tbody>
            {rows.map(({ row, memberNo }) => (
              <tr key={row.id} className="align-top">
                <td className="text-slate-500">{row.rowNumber}</td>
                <td>{row.values.fullName}</td>
                <td className="font-mono text-xs">{row.values.employeeNo ?? "—"}</td>
                <td className="text-sm whitespace-nowrap">{row.values.dateJoined && /^\d{4}-\d{2}-\d{2}$/.test(row.values.dateJoined) ? formatDate(row.values.dateJoined) : row.values.dateJoined?.replace(/^invalid:/, "") ?? "—"}</td>
                <td className="text-sm">{row.values.phone ?? "—"}</td>
                <td className={`text-sm ${STATUS[row.status][1]}`}>
                  {memberNo ? <Link href={`/members/${row.memberId}`} className="font-mono text-brand-700 hover:underline">Added as {memberNo}</Link> : STATUS[row.status][0]}
                  {row.message && <div className="text-xs">{row.message}</div>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="py-8 text-center text-slate-500">Nothing here — no problems.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
