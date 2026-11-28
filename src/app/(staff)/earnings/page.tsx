import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { formatDateTime, formatKobo, todayLagos } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { listRuns } from "@/server/dividends";
import { prepareAction } from "./actions";
import { PrepareForm } from "./forms";

export const metadata = { title: "Yearly earnings payout" };

export default async function EarningsPage() {
  const user = await requireUser();
  if (!user.permissions.has("interest.run") && !user.permissions.has("interest.post")) redirect("/forbidden");
  const runs = await listRuns();
  const lastYear = Number(todayLagos().slice(0, 4)) - 1;
  const years = Array.from({ length: lastYear - 2018 }, (_, i) => lastYear - i);
  return (
    <>
      <PageHeader
        title="Yearly earnings payout"
        subtitle="Each member's earnings are worked out monthly on their savings; the cooperative then declares what percentage is paid (e.g. 30% in 2023, 35% in 2024, 50% in 2025)."
      />
      {user.permissions.has("interest.run") && (
        <section className="card mb-6 max-w-2xl">
          <h2 className="mb-3 font-semibold">Prepare a payout</h2>
          <PrepareForm action={prepareAction} years={years} defaultYear={lastYear} />
        </section>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Year</th><th className="text-right">Payout %</th><th>Method</th><th className="text-right">Members</th><th className="text-right">Computed earnings</th><th className="text-right">Payout</th><th>Status</th><th>Prepared</th></tr></thead>
          <tbody>
            {runs.map(({ run: r, createdByName }) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td><Link href={`/earnings/${r.id}`} className="font-medium text-brand-700 hover:underline">{r.year}</Link></td>
                <td className="text-right">{Number(r.payoutPercent)}%</td>
                <td>{r.method === "pay_out" ? "Paid out" : "To savings"}</td>
                <td className="text-right">{r.memberCount}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(r.totalEarningsKobo)}</td>
                <td className="text-right font-medium whitespace-nowrap">{formatKobo(r.totalPayoutKobo)}</td>
                <td className="capitalize">{r.status}</td>
                <td className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(r.createdAt)} · {createdByName ?? "System"}</td>
              </tr>
            ))}
            {!runs.length && <tr><td colSpan={8} className="py-8 text-center text-slate-500">No payouts prepared yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
