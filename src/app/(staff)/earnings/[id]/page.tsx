import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { formatDateTime, formatKobo } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { getRun } from "@/server/dividends";
import { deleteDraftAction, postAction, reverseAction } from "../actions";
import { PostForm, ReverseForm } from "../forms";

export const metadata = { title: "Earnings payout" };

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!user.permissions.has("interest.run") && !user.permissions.has("interest.post")) redirect("/forbidden");
  const d = await getRun(Number((await params).id));
  if (!d) notFound();
  const { run } = d;
  const top = [...d.lines].sort((a, b) => b.line.payoutKobo - a.line.payoutKobo);
  return (
    <>
      <PageHeader
        title={`${run.year} earnings payout`}
        subtitle={`${Number(run.payoutPercent)}% of computed earnings · ${run.method === "pay_out" ? "paid out (cash/transfer)" : "credited to savings"} · ${run.status}`}
        actions={
          <>
            <a href={`/earnings/${run.id}/export`} className="btn-secondary">Download list (.xlsx)</a>
            <Link href="/earnings" className="btn-secondary">All payouts</Link>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Members", String(run.memberCount)],
          ["Computed earnings", formatKobo(run.totalEarningsKobo)],
          [`Payout (${Number(run.payoutPercent)}%)`, formatKobo(run.totalPayoutKobo)],
          ["Kept by the cooperative", formatKobo(run.totalEarningsKobo - run.totalPayoutKobo)],
        ].map(([k, v]) => (
          <div key={k} className="card p-4">
            <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{k}</div>
            <div className="mt-1 text-lg font-semibold">{v}</div>
          </div>
        ))}
      </div>
      {run.note && <p className="mb-4 text-sm text-slate-600">Note: {run.note}</p>}
      <p className="mb-4 text-xs text-slate-500">
        Prepared {formatDateTime(run.createdAt)} by {d.createdByName ?? "System"}
        {run.postedAt && ` · posted ${formatDateTime(run.postedAt)} by ${d.postedByName}`}
        {run.reversedAt && ` · reversed ${formatDateTime(run.reversedAt)} by ${d.reversedByName}`}
      </p>

      {run.status === "draft" && (
        <section className="card mb-6 max-w-2xl">
          <h2 className="mb-2 font-semibold">Review, then post</h2>
          {user.permissions.has("interest.post") ? (
            <PostForm action={postAction.bind(null, run.id)} count={run.memberCount} totalKobo={run.totalPayoutKobo} method={run.method} />
          ) : (
            <p className="text-sm text-slate-600">An administrator with posting rights must post this.</p>
          )}
          <form action={deleteDraftAction.bind(null, run.id)} className="mt-4 border-t border-slate-100 pt-3">
            <button className="text-sm text-slate-500 hover:underline">Delete draft</button>
          </form>
        </section>
      )}
      {run.status === "posted" && (
        <div className="mb-6 space-y-3">
          <Alert kind="success">Posted. Members see this payout on their account and statement.</Alert>
          {user.permissions.has("interest.post") && <ReverseForm action={reverseAction.bind(null, run.id)} />}
        </div>
      )}
      {run.status === "reversed" && <div className="mb-6"><Alert kind="warning">Reversed. Prepare a new payout for {run.year} if needed.</Alert></div>}

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Member</th><th className="text-right">Savings 1 Jan</th><th className="text-right">Saved in year</th><th className="text-right">Savings 31 Dec</th><th className="text-right">Computed earnings</th><th className="text-right">Payout</th></tr></thead>
          <tbody>
            {top.map(({ line, memberNo, name, status }) => (
              <tr key={line.id}>
                <td><Link href={`/members/${line.memberId}`} className="hover:underline"><span className="font-mono text-xs text-brand-700">{memberNo}</span> {name}</Link>{status !== "active" && <span className="ml-1 text-xs text-slate-400">({status})</span>}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(line.openingKobo)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(line.contributionsKobo)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(line.closingKobo)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(line.earningsKobo)}</td>
                <td className="text-right font-medium whitespace-nowrap">{formatKobo(line.payoutKobo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
