import Link from "next/link";
import { notFound } from "next/navigation";
import { LoansNav } from "@/components/loans-nav";
import { Alert, PageHeader } from "@/components/ui";
import { formatDate, formatKobo, todayLagos } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { getPayoutBatch } from "@/server/loans/payouts";
import { cancelPayoutAction, commitPayoutAction, setPayoutRowAction, uploadPayoutAction } from "../../actions";
import { ConfirmCommitForm, PayoutRowForm, UploadForm } from "../../forms";

export const metadata = { title: "Payout list" };

const STATUS = {
  unpaid: ["Not paid yet", "text-slate-500"],
  ready: ["Ready", "text-emerald-700"],
  error: ["Check", "text-red-700"],
  paid: ["Paid — loan active", "text-emerald-700 font-medium"],
} as const;

export default async function PayoutPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("loan.manage");
  const id = Number((await params).id);
  const d = await getPayoutBatch(id);
  if (!d) notFound();
  const open = d.batch.status === "open";
  const today = todayLagos();
  const missingBank = d.rows.filter((r) => !r.member.accountNumber).length;

  return (
    <>
      <PageHeader
        title={d.batch.name}
        subtitle={`Payout list #${d.batch.id} · ${d.counts.total} loans · ${formatKobo(d.totals.approved)} approved`}
        actions={<a href={`/loans/payouts/${id}/sheet`} className="btn-primary">Download sheet (.xlsx)</a>}
      />
      <LoansNav current="/loans/payouts" />
      {d.batch.status === "cancelled" && <Alert kind="warning">This list was cancelled. Its loans are back in the queue for a new list.</Alert>}
      {open && missingBank > 0 && (
        <div className="mb-4"><Alert kind="warning">{missingBank} member{missingBank === 1 ? " has" : "s have"} no bank account recorded. Add it on their member page, or pay another way.</Alert></div>
      )}

      {open && (
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <section className="card">
            <h2 className="mb-1 font-semibold">1. Pay, then record it</h2>
            <p className="mb-3 text-sm text-slate-600">
              Download the sheet, pay each member, fill in <strong>Amount paid</strong>, <strong>Date paid</strong> and <strong>Payment reference</strong>, and upload it back. Or use <em>Mark paid</em> on a single row below.
            </p>
            <UploadForm action={uploadPayoutAction.bind(null, id)} label="Filled-in payout sheet" help="Rows left blank stay unpaid; they can go in a later list." />
          </section>
          <section className="card">
            <h2 className="mb-3 font-semibold">2. Confirm the payments</h2>
            <ConfirmCommitForm
              action={commitPayoutAction.bind(null, id)}
              count={d.counts.ready}
              totalKobo={d.totals.ready}
              sentence="Record {count} loans as paid, totalling {total}. Each loan becomes active and repayments start being tracked."
              button="Record payments"
            />
            {d.counts.error > 0 && <p className="mt-2 text-sm text-red-700">{d.counts.error} row(s) need checking first (see below).</p>}
            <form action={cancelPayoutAction.bind(null, id)} className="mt-4 border-t border-slate-100 pt-3">
              <button className="text-sm text-slate-500 hover:underline">Cancel this list</button>
            </form>
          </section>
        </div>
      )}
      {d.batch.status === "committed" && (
        <div className="mb-4"><Alert kind="success">{d.counts.paid} loans paid out, totalling {formatKobo(d.totals.paid)}. {d.counts.unpaid + d.counts.error > 0 && "Unpaid rows can go in a new list."}</Alert></div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr><th>ID</th><th>Member</th><th>Bank</th><th className="text-right">Approved</th><th className="text-right">Monthly × months</th><th>Paid</th><th>Status</th>{open && <th></th>}</tr>
          </thead>
          <tbody>
            {d.rows.map(({ row, offer, member, app, schemeName }) => (
              <tr key={row.id} className="align-top">
                <td className="text-slate-500">{row.id}</td>
                <td>
                  <Link href={`/loans/${app.id}`} className="hover:underline"><span className="font-mono text-xs text-brand-700">{member.memberNo}</span> {member.fullName}</Link>
                  <div className="text-xs text-slate-500">{schemeName ?? `General — ${app.loanType}`}</div>
                </td>
                <td className="text-xs">{member.accountNumber ? <>{member.bankName}<br /><span className="font-mono">{member.accountNumber}</span></> : <span className="text-amber-700">No account</span>}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(row.approvedKobo)}</td>
                <td className="text-right text-xs whitespace-nowrap">{formatKobo(offer.instalmentKobo)} × {offer.tenureMonths}</td>
                <td className="text-xs whitespace-nowrap">{row.amountPaidKobo !== null ? <>{formatKobo(row.amountPaidKobo)}<br />{row.paidOn && formatDate(row.paidOn)} {row.reference}</> : "—"}</td>
                <td className={`text-sm ${STATUS[row.status][1]}`}>{STATUS[row.status][0]}{row.message && <div className="text-xs">{row.message}</div>}</td>
                {open && (
                  <td>
                    {row.status !== "paid" && (
                      <PayoutRowForm
                        action={setPayoutRowAction.bind(null, id, row.id)}
                        amountNaira={String((row.amountPaidKobo ?? row.approvedKobo) / 100)}
                        paidOn={row.paidOn ?? ""}
                        reference={row.reference ?? ""}
                        today={today}
                      />
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
