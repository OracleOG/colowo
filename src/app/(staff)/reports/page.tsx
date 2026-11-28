import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { formatDate, formatKobo } from "@/lib/format";
import { formatPeriod } from "@/lib/period";
import { requirePermission } from "@/server/auth/session";
import { listSchemes } from "@/server/loans/applications";
import { balancesReport, loansReport, savingsReport } from "@/server/reports";
import { normaliseRange } from "@/server/statements";

export const metadata = { title: "Reports" };

const TYPES = [
  { key: "savings", label: "Savings" },
  { key: "loans", label: "Loans" },
  { key: "balances", label: "Total balances" },
] as const;

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</div>
      <div className={`mt-1 text-lg font-semibold ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("report.view");
  const sp = await searchParams;
  const type = (TYPES.find((t) => t.key === sp.type)?.key ?? "savings") as (typeof TYPES)[number]["key"];
  const range = normaliseRange(sp.from, sp.to);
  const status = (["active", "suspended", "exited"].includes(sp.status ?? "") ? sp.status : "all") as "all";
  const scheme = sp.scheme ?? "all";
  const qs = (extra: Record<string, string>) => new URLSearchParams({ type, from: range.from, to: range.to, status, scheme, ...extra }).toString();
  const schemes = type === "loans" ? await listSchemes() : [];

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Straight from the ledgers. Savings and loans are always shown separately."
        actions={<a href={`/reports/export?${qs({})}`} className="btn-primary">Download Excel</a>}
      />
      <nav className="mb-4 flex flex-wrap gap-2">
        {TYPES.map((t) => (
          <Link key={t.key} href={`?${new URLSearchParams({ type: t.key, from: range.from, to: range.to })}`} className={`rounded-full px-3 py-1 text-sm ${type === t.key ? "bg-brand-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}>
            {t.label}
          </Link>
        ))}
      </nav>
      <form className="mb-5 flex flex-wrap items-end gap-2">
        <input type="hidden" name="type" value={type} />
        {type !== "balances" && (
          <div>
            <label className="label" htmlFor="from">From</label>
            <input id="from" name="from" type="month" defaultValue={range.from} className="input w-auto" />
          </div>
        )}
        <div>
          <label className="label" htmlFor="to">{type === "balances" ? "As at end of" : "To"}</label>
          <input id="to" name="to" type="month" defaultValue={range.to} className="input w-auto" />
        </div>
        {type === "loans" ? (
          <div>
            <label className="label" htmlFor="scheme">Loans</label>
            <select id="scheme" name="scheme" defaultValue={scheme} className="input w-auto">
              <option value="all">All loans</option>
              <option value="general">General requests</option>
              {schemes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="status">Members</label>
            <select id="status" name="status" defaultValue={status} className="input w-auto">
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="exited">Exited</option>
            </select>
          </div>
        )}
        <button className="btn-secondary">Show</button>
      </form>

      {type === "savings" && <SavingsReport range={range} status={status} />}
      {type === "loans" && <LoansReport range={range} scheme={scheme} />}
      {type === "balances" && <BalancesReport asOf={range.to} status={status} />}
    </>
  );
}

async function SavingsReport({ range, status }: { range: { from: string; to: string }; status: "all" }) {
  const r = await savingsReport({ ...range, status });
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={`Opening (${formatPeriod(range.from)})`} value={formatKobo(r.totals.opening)} />
        <Stat label="Contributions" value={formatKobo(r.totals.contributions)} tone="text-emerald-700" />
        <Stat label="Withdrawals" value={formatKobo(r.totals.withdrawals)} />
        <Stat label={`Closing (${formatPeriod(range.to)})`} value={formatKobo(r.totals.closing)} />
      </div>
      {r.monthly.length > 0 && (
        <details className="card mb-4">
          <summary className="cursor-pointer font-semibold">Contributions by month</summary>
          <table className="table mt-3">
            <thead><tr><th>Month</th><th className="text-right">Members</th><th className="text-right">Contributions</th></tr></thead>
            <tbody>
              {r.monthly.map((m) => (
                <tr key={m.period}><td>{formatPeriod(m.period)}</td><td className="text-right">{m.members}</td><td className="text-right">{formatKobo(m.contributions)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr><th>Member</th><th className="text-right">Opening</th><th className="text-right">Contributions</th><th className="text-right">Withdrawals</th><th className="text-right">Adjust.</th><th className="text-right">Earnings in</th><th className="text-right">Closing</th></tr>
          </thead>
          <tbody>
            {r.rows.map((x) => (
              <tr key={x.memberId}>
                <td><Link href={`/members/${x.memberId}`} className="hover:underline"><span className="font-mono text-xs text-brand-700">{x.memberNo}</span> {x.name}</Link>{x.status !== "active" && <span className="ml-1 text-xs text-slate-400">({x.status})</span>}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(x.opening)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(x.contributions)}</td>
                <td className="text-right whitespace-nowrap">{x.withdrawals ? formatKobo(x.withdrawals) : "—"}</td>
                <td className="text-right whitespace-nowrap">{x.adjustments ? formatKobo(x.adjustments) : "—"}</td>
                <td className="text-right whitespace-nowrap">{x.dividends ? formatKobo(x.dividends) : "—"}</td>
                <td className="text-right font-medium whitespace-nowrap">{formatKobo(x.closing)}</td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold">
              <td>Total · {r.rows.length} members</td>
              <td className="text-right">{formatKobo(r.totals.opening)}</td>
              <td className="text-right">{formatKobo(r.totals.contributions)}</td>
              <td className="text-right">{formatKobo(r.totals.withdrawals)}</td>
              <td className="text-right">{formatKobo(r.totals.adjustments)}</td>
              <td className="text-right">{formatKobo(r.totals.dividends)}</td>
              <td className="text-right">{formatKobo(r.totals.closing)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

async function LoansReport({ range, scheme }: { range: { from: string; to: string }; scheme: string }) {
  const r = await loansReport({ ...range, scheme });
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Loans" value={`${r.totals.active} active / ${r.totals.loans}`} />
        <Stat label="Paid out in period" value={formatKobo(r.totals.paidOutInPeriod)} />
        <Stat label="Repaid in period" value={formatKobo(r.totals.repaidInPeriod)} tone="text-emerald-700" />
        <Stat label={`Owed at end of ${formatPeriod(range.to)}`} value={formatKobo(r.totals.owedAtEnd)} />
        <Stat label={`Behind (${r.totals.inArrears} loans)`} value={formatKobo(r.totals.arrears)} tone={r.totals.arrears ? "text-red-700" : ""} />
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr><th>Member</th><th>Loan</th><th>Paid out</th><th className="text-right">Received</th><th className="text-right">Repaid in period</th><th className="text-right">Repaid to date</th><th className="text-right">Owed at end</th><th className="text-right">Behind</th></tr>
          </thead>
          <tbody>
            {r.rows.map((x) => (
              <tr key={x.loanId}>
                <td><Link href={`/loans/${x.applicationId}`} className="hover:underline"><span className="font-mono text-xs text-brand-700">{x.memberNo}</span> {x.name}</Link></td>
                <td className="text-sm">{x.loan}</td>
                <td className="text-sm whitespace-nowrap">{formatDate(x.disbursedOn)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(x.principal)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(x.repaidInPeriod)}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(x.repaidToDate)}</td>
                <td className="text-right font-medium whitespace-nowrap">{x.completed ? <span className="text-emerald-700">Completed</span> : formatKobo(x.owedAtEnd)}</td>
                <td className={`text-right whitespace-nowrap ${x.arrears ? "text-red-700" : "text-slate-400"}`}>{x.arrears ? formatKobo(x.arrears) : "—"}</td>
              </tr>
            ))}
            {!r.rows.length && <tr><td colSpan={8} className="py-8 text-center text-slate-500">No loans paid out by then.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function BalancesReport({ asOf, status }: { asOf: string; status: "all" }) {
  const r = await balancesReport({ asOf, status });
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Members' savings" value={formatKobo(r.totals.savings)} />
        <Stat label={`Loans owed (${r.totals.membersWithLoans} members)`} value={formatKobo(r.totals.loans)} />
        <Stat label="Net (savings − loans)" value={formatKobo(r.totals.net)} />
        <Stat label={`Loan interest charged ${r.income.year}`} value={formatKobo(r.income.loanInterestKobo)} tone="text-emerald-700" />
      </div>
      <p className="mb-3 text-sm text-slate-500">
        Net position is for the cooperative&apos;s records only; members never see their savings reduced by a loan. Business (shop/trading) income will appear here once that module exists.
      </p>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Member</th><th className="text-right">Savings</th><th className="text-right">Loans owed</th><th className="text-right">Net</th></tr></thead>
          <tbody>
            {r.rows.map((x) => (
              <tr key={x.memberId}>
                <td><Link href={`/members/${x.memberId}`} className="hover:underline"><span className="font-mono text-xs text-brand-700">{x.memberNo}</span> {x.name}</Link>{x.status !== "active" && <span className="ml-1 text-xs text-slate-400">({x.status})</span>}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(x.savings)}</td>
                <td className="text-right whitespace-nowrap">{x.loans ? formatKobo(x.loans) : "—"}</td>
                <td className={`text-right whitespace-nowrap ${x.net < 0 ? "text-red-700" : ""}`}>{formatKobo(x.net)}</td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold">
              <td>Total · {r.totals.members} members</td>
              <td className="text-right">{formatKobo(r.totals.savings)}</td>
              <td className="text-right">{formatKobo(r.totals.loans)}</td>
              <td className="text-right">{formatKobo(r.totals.net)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
