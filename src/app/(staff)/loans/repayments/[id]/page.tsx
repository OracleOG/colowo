import { notFound } from "next/navigation";
import { LoansNav } from "@/components/loans-nav";
import { Alert, PageHeader } from "@/components/ui";
import { formatDate, formatKobo } from "@/lib/format";
import { formatPeriod, isPeriod } from "@/lib/period";
import { requirePermission } from "@/server/auth/session";
import { getRepaymentBatch } from "@/server/loans/repayment-upload";
import { cancelRepaymentsAction, commitRepaymentsAction } from "../../actions";
import { ConfirmCommitForm } from "../../forms";

export const metadata = { title: "Repayment upload" };

export default async function RepaymentBatchPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("loan.manage");
  const id = Number((await params).id);
  const d = await getRepaymentBatch(id);
  if (!d) notFound();
  const inReview = d.batch.status === "in_review";
  return (
    <>
      <PageHeader title={`Repayment upload #${id}`} subtitle={d.batch.fileName} />
      <LoansNav current="/loans/repayments" />
      {inReview ? (
        <section className="card mb-6 max-w-2xl">
          <ConfirmCommitForm
            action={commitRepaymentsAction.bind(null, id)}
            count={d.ok.count}
            totalKobo={d.ok.totalKobo}
            sentence="Post {count} repayments totalling {total} to the loans below."
            button="Post repayments"
          />
          {d.errors > 0 && <p className="mt-2 text-sm text-red-700">{d.errors} row(s) have problems and will not be posted. Fix them in the sheet and upload those rows again.</p>}
          <form action={cancelRepaymentsAction.bind(null, id)} className="mt-3 border-t border-slate-100 pt-3"><button className="text-sm text-slate-500 hover:underline">Cancel this upload</button></form>
        </section>
      ) : (
        <div className="mb-4"><Alert kind={d.batch.status === "committed" ? "success" : "warning"}>{d.batch.status === "committed" ? "Posted." : "Cancelled — nothing was posted."}</Alert></div>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Row</th><th>Member</th><th>Loan</th><th className="text-right">Amount</th><th>Month</th><th>Date</th><th>Reference</th><th>Result</th></tr></thead>
          <tbody>
            {d.rows.map(({ row, memberNo, memberName }) => (
              <tr key={row.id} className="align-top">
                <td className="text-slate-500">{row.rowNumber}</td>
                <td>{memberNo ? <><span className="font-mono text-xs">{memberNo}</span> {memberName}</> : row.memberRef ?? "—"}</td>
                <td>{row.loanId ?? row.loanRef ?? "—"}</td>
                <td className="text-right whitespace-nowrap">{row.amountKobo !== null ? formatKobo(row.amountKobo) : "—"}</td>
                <td className="whitespace-nowrap">{row.period && isPeriod(row.period) ? formatPeriod(row.period) : row.period ?? "—"}</td>
                <td className="whitespace-nowrap">{row.paidOn ? formatDate(row.paidOn) : "—"}</td>
                <td className="text-xs">{row.reference}</td>
                <td className={row.status === "error" ? "text-sm text-red-700" : "text-sm text-emerald-700"}>{row.postedAt ? "Posted" : row.status === "error" ? row.message : "Ready"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
