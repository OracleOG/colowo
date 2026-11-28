import Link from "next/link";
import { LoansNav } from "@/components/loans-nav";
import { PageHeader } from "@/components/ui";
import { formatDateTime, formatKobo } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { listRepaymentBatches } from "@/server/loans/repayment-upload";
import { uploadRepaymentsAction } from "../actions";
import { UploadForm } from "../forms";

export const metadata = { title: "Repayment uploads" };

export default async function RepaymentsPage() {
  await requirePermission("loan.manage");
  const batches = await listRepaymentBatches();
  return (
    <>
      <PageHeader
        title="Repayment uploads"
        subtitle="For loan repayments made outside payroll (cash, transfers), or a separate loan file. Payroll deductions are split automatically when the monthly bank file is committed."
      />
      <LoansNav current="/loans/repayments" />
      <section className="card mb-6 max-w-2xl space-y-4">
        <div>
          <h2 className="font-semibold">1. Download the template</h2>
          <p className="mb-2 text-sm text-slate-600">It lists every loan being repaid. Fill in Amount paid, Month, Date paid and Reference for each repayment received; copy a row for a second payment.</p>
          <a href="/loans/repayments/template" download className="btn-secondary">Download template (.xlsx)</a>
        </div>
        <div className="border-t border-slate-100 pt-4">
          <h2 className="mb-2 font-semibold">2. Upload it</h2>
          <UploadForm action={uploadRepaymentsAction} label="Filled-in repayment sheet" help="Nothing is posted until you review and confirm." />
        </div>
        <p className="text-xs text-slate-500">For a single repayment, open the loan and use “Record repayment”.</p>
      </section>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>#</th><th>File</th><th className="text-right">Rows</th><th className="text-right">Problems</th><th className="text-right">Valid total</th><th>Status</th><th>Uploaded</th></tr></thead>
          <tbody>
            {batches.map(({ batch: b, uploadedByName, rows, errors, okTotal }) => (
              <tr key={b.id} className="hover:bg-slate-50">
                <td><Link className="text-brand-700 hover:underline" href={`/loans/repayments/${b.id}`}>#{b.id}</Link></td>
                <td>{b.fileName}</td>
                <td className="text-right">{rows}</td>
                <td className={`text-right ${errors ? "text-red-700" : ""}`}>{errors}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(Number(okTotal))}</td>
                <td>{b.status === "in_review" ? "In review" : b.status === "committed" ? "Posted" : "Cancelled"}</td>
                <td className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(b.createdAt)} · {uploadedByName}</td>
              </tr>
            ))}
            {!batches.length && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No uploads yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
