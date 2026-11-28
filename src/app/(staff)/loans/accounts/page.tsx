import Link from "next/link";
import { redirect } from "next/navigation";
import { LOAN_TYPE_LABEL } from "@/components/loans";
import { LoansNav } from "@/components/loans-nav";
import { PageHeader } from "@/components/ui";
import { formatDate, formatKobo } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { listSchemes } from "@/server/loans/applications";
import { listLoanAccounts } from "@/server/loans/ledger";

export const metadata = { title: "Loans being repaid" };

export default async function LoanAccountsPage({ searchParams }: { searchParams: Promise<{ scheme?: string; status?: string }> }) {
  const user = await requireUser();
  if (!user.permissions.has("loan.manage") && !user.permissions.has("loan.approve") && !user.permissions.has("ledger.view")) redirect("/forbidden");
  const sp = await searchParams;
  const status = sp.status === "completed" ? "completed" : sp.status === "all" ? undefined : "active";
  const schemeId = sp.scheme && sp.scheme !== "all" ? sp.scheme : undefined;
  const [loans, schemes] = await Promise.all([
    listLoanAccounts({ status, schemeId: schemeId && schemeId !== "general" ? Number(schemeId) : undefined }),
    listSchemes(),
  ]);
  const shown = schemeId === "general" ? loans.filter((l) => !l.schemeId) : loans;
  const total = (f: (l: (typeof shown)[number]) => number) => shown.reduce((s, l) => s + f(l), 0);

  return (
    <>
      <PageHeader title="Loans" subtitle="Everyone who has been paid a loan, what they received and what they still owe." />
      <LoansNav current="/loans/accounts" />
      <form className="mb-4 flex flex-wrap gap-2">
        <select name="scheme" defaultValue={sp.scheme ?? "all"} className="input w-auto">
          <option value="all">All loans</option>
          <option value="general">General requests only</option>
          {schemes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select name="status" defaultValue={sp.status ?? "active"} className="input w-auto">
          <option value="active">Being repaid</option>
          <option value="completed">Completed</option>
          <option value="all">All</option>
        </select>
        <button className="btn-secondary">Show</button>
      </form>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Loans", String(shown.length)],
          ["Paid out", formatKobo(total((l) => l.principalKobo))],
          ["Repaid", formatKobo(total((l) => l.position.repaidKobo))],
          ["Still owed", formatKobo(total((l) => Math.max(0, l.position.owedKobo)))],
        ].map(([k, v]) => (
          <div key={k} className="card p-4">
            <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{k}</div>
            <div className="mt-1 text-lg font-semibold">{v}</div>
          </div>
        ))}
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Loan</th>
              <th>Paid out</th>
              <th className="text-right">Received</th>
              <th className="text-right">Total to repay</th>
              <th className="text-right">Repaid</th>
              <th className="text-right">Owed</th>
              <th className="text-right">Behind</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td><Link href={`/loans/${l.applicationId}`} className="hover:underline"><span className="font-mono text-xs text-brand-700">{l.memberNo}</span> {l.memberName}</Link></td>
                <td className="text-sm">{l.schemeName ?? LOAN_TYPE_LABEL[l.loanType]}</td>
                <td className="text-sm whitespace-nowrap">{formatDate(l.disbursedOn)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(l.principalKobo)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(l.totalKobo)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(l.position.repaidKobo)}</td>
                <td className="text-right font-medium whitespace-nowrap">{l.status === "completed" ? <span className="text-emerald-700">Completed</span> : formatKobo(l.position.owedKobo)}</td>
                <td className={`text-right whitespace-nowrap ${l.position.arrearsKobo ? "text-red-700" : "text-slate-400"}`}>{l.position.arrearsKobo ? formatKobo(l.position.arrearsKobo) : "—"}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={8} className="py-10 text-center text-slate-500">No loans here yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
