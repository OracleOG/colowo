import Link from "next/link";
import { LoansNav } from "@/components/loans-nav";
import { PageHeader } from "@/components/ui";
import { formatDateTime, formatKobo } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { listSchemes } from "@/server/loans/applications";
import { listPayoutBatches, payableApplications } from "@/server/loans/payouts";
import { createPayoutAction } from "../actions";
import { CreatePayoutForm } from "../forms";

export const metadata = { title: "Payouts" };

export default async function PayoutsPage() {
  await requirePermission("loan.manage");
  const [batches, waiting, schemes] = await Promise.all([listPayoutBatches(), payableApplications(), listSchemes()]);
  return (
    <>
      <PageHeader title="Payouts" subtitle="Approval is not payment. Make a list of accepted loans, pay them, then record what was paid." />
      <LoansNav current="/loans/payouts" />
      <section className="card mb-6 max-w-2xl">
        <h2 className="mb-3 font-semibold">New payout list</h2>
        <CreatePayoutForm action={createPayoutAction} schemes={schemes} waiting={waiting.length} />
      </section>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>#</th><th>Name</th><th className="text-right">Loans</th><th className="text-right">Approved total</th><th className="text-right">Paid</th><th>Status</th><th>Created</th></tr></thead>
          <tbody>
            {batches.map(({ batch: b, createdByName, rows, totalKobo, paid }) => (
              <tr key={b.id} className="hover:bg-slate-50">
                <td><Link className="text-brand-700 hover:underline" href={`/loans/payouts/${b.id}`}>#{b.id}</Link></td>
                <td>{b.name}</td>
                <td className="text-right">{rows}</td>
                <td className="text-right whitespace-nowrap">{formatKobo(Number(totalKobo))}</td>
                <td className="text-right">{paid}</td>
                <td className="capitalize">{b.status === "open" ? "Open — being paid" : b.status}</td>
                <td className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(b.createdAt)} · {createdByName}</td>
              </tr>
            ))}
            {!batches.length && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No payout lists yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
