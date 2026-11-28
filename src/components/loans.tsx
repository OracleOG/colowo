import type { LoanAccount, LoanApplication, LoanOffer, LoanTxn } from "@/db/schema";
import type { LoanPosition } from "@/server/loans/ledger";
import { formatDate, formatDateTime, formatKobo } from "@/lib/format";
import { formatPeriod } from "@/lib/period";

export const LOAN_TYPE_LABEL: Record<LoanApplication["loanType"], string> = {
  regular: "Regular loan",
  commodity: "Commodity loan",
  special: "Special loan",
};

const STATUS: Record<LoanApplication["status"], { label: string; style: string }> = {
  submitted: { label: "Waiting for review", style: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  offered: { label: "Offer made", style: "bg-sky-50 text-sky-800 ring-sky-600/20" },
  adjustment_requested: { label: "Adjustment requested", style: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  accepted: { label: "Accepted — awaiting payment", style: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" },
  declined: { label: "Declined", style: "bg-slate-100 text-slate-600 ring-slate-500/20" },
  rejected: { label: "Not approved", style: "bg-red-50 text-red-700 ring-red-600/20" },
  cancelled: { label: "Cancelled", style: "bg-slate-100 text-slate-600 ring-slate-500/20" },
  disbursed: { label: "Paid out", style: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" },
};

export function LoanStatusBadge({ status }: { status: LoanApplication["status"] }) {
  const s = STATUS[status];
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${s.style}`}>{s.label}</span>;
}

/** The terms of an offer, laid out for a phone first. */
export function OfferTerms({ offer }: { offer: LoanOffer }) {
  const rows: [string, React.ReactNode][] = [
    ["Amount you receive", <strong key="a">{formatKobo(offer.amountKobo)}</strong>],
    [`Interest (${Number(offer.ratePercent)}%)`, formatKobo(offer.interestKobo)],
    ["Total to repay", <strong key="t">{formatKobo(offer.totalKobo)}</strong>],
    ["Monthly repayment", `${formatKobo(offer.instalmentKobo)} × ${offer.tenureMonths} months`],
    ["First repayment", formatPeriod(offer.firstRepaymentPeriod)],
  ];
  return (
    <div>
      <dl className="divide-y divide-slate-100 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 py-2">
            <dt className="text-slate-500">{k}</dt>
            <dd className="text-right">{v}</dd>
          </div>
        ))}
      </dl>
      {offer.conditions && <p className="mt-2 rounded-md bg-slate-50 p-2 text-sm text-slate-700">{offer.conditions}</p>}
      <p className="mt-2 text-xs text-slate-500">
        Offer {offer.version > 1 ? `(revision ${offer.version}) ` : ""}valid until {formatDate(offer.validUntil)}.
        {offer.tenureMonths > 1 && offer.instalmentKobo * offer.tenureMonths !== offer.totalKobo && " The last month is slightly less."}
      </p>
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = {
  applied: "Applied",
  offered: "Offer made",
  offer_withdrawn: "Earlier offer replaced",
  accepted: "Offer accepted",
  declined: "Offer declined",
  adjustment_requested: "Asked for an adjustment",
  rejected: "Not approved",
  cancelled: "Cancelled",
  disbursed: "Paid out",
  completed: "Fully repaid",
  reopened: "Reopened (balance owing again)",
};

export function LoanTimeline({
  events,
  showActors,
}: {
  events: { e: { id: number; kind: string; note: string | null; at: Date; onBehalf: boolean }; actorName: string | null }[];
  showActors: boolean;
}) {
  return (
    <ol className="space-y-3">
      {events.map(({ e, actorName }) => (
        <li key={e.id} className="border-l-2 border-slate-200 pl-3">
          <div className="text-sm font-medium">{EVENT_LABEL[e.kind] ?? e.kind}</div>
          {e.note && <div className="text-sm text-slate-600">{e.note}</div>}
          <div className="text-xs text-slate-400">
            {formatDateTime(e.at)}
            {showActors && actorName && ` · ${actorName}`}
            {e.onBehalf && " · on the member's behalf"}
          </div>
        </li>
      ))}
    </ol>
  );
}


/** Where a loan stands — shown the same way to staff and members. */
export function LoanPositionCard({ account, position }: { account: LoanAccount; position: LoanPosition }) {
  const done = account.status === "completed";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-slate-500">{done ? "Fully repaid" : "Balance owed"}</span>
        <span className={`text-2xl font-semibold ${done ? "text-emerald-700" : ""}`}>{formatKobo(Math.max(position.owedKobo, 0))}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className="h-full bg-brand-600" style={{ width: `${Math.min(100, Math.round((position.repaidKobo / account.totalKobo) * 100))}%` }} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-slate-500">Received</dt><dd className="text-right">{formatKobo(account.principalKobo)}</dd>
        <dt className="text-slate-500">Total to repay</dt><dd className="text-right">{formatKobo(account.totalKobo)}</dd>
        <dt className="text-slate-500">Repaid so far</dt><dd className="text-right">{formatKobo(position.repaidKobo)}</dd>
        {!done && (
          <>
            <dt className="text-slate-500">Monthly</dt><dd className="text-right">{formatKobo(account.instalmentKobo)}</dd>
            <dt className="text-slate-500">Months left</dt><dd className="text-right">{position.monthsLeft}</dd>
            <dt className="text-slate-500">Repayments from</dt><dd className="text-right">{formatPeriod(account.firstRepaymentPeriod)}</dd>
          </>
        )}
        <dt className="text-slate-500">Paid out</dt><dd className="text-right">{formatDate(account.disbursedOn)}</dd>
      </dl>
      {position.arrearsKobo > 0 && !done && (
        <p className="mt-3 rounded-md bg-red-50 p-2 text-sm text-red-800">Behind by {formatKobo(position.arrearsKobo)} ({position.monthsDue} month{position.monthsDue === 1 ? "" : "s"} due so far).</p>
      )}
    </div>
  );
}

const LOAN_TXN_LABEL: Record<LoanTxn["type"], string> = {
  disbursement: "Paid out",
  interest: "Interest",
  repayment: "Repayment",
  adjustment: "Adjustment",
  reversal: "Reversal",
  migrated_opening: "Opening balance (migrated)",
};
const SOURCE: Record<LoanTxn["source"], string> = { import: "Payroll", manual: "Cash/transfer", upload: "Uploaded sheet", payout: "Payout", migration: "Migration", seed: "Demo" };

export function LoanTxnList({
  txns,
  staff,
  renderAction,
}: {
  txns: (LoanTxn & { createdByName: string | null; reversedById: number | null })[];
  staff?: boolean;
  renderAction?: (t: LoanTxn & { reversedById: number | null }) => React.ReactNode;
}) {
  if (!txns.length) return <p className="text-sm text-slate-500">No transactions.</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {txns.map((t) => (
        <li key={t.id} className={`flex items-start justify-between gap-3 py-2.5 ${t.reversedById || t.type === "reversal" ? "text-slate-400" : ""}`}>
          <div className="min-w-0">
            <div className="text-sm font-medium">
              {formatPeriod(t.period)} · {LOAN_TXN_LABEL[t.type]}
              {t.reversedById && <span className="ml-1 text-xs font-normal">(reversed)</span>}
            </div>
            <div className="text-xs text-slate-500">
              {SOURCE[t.source]}
              {t.reference && ` · ${t.reference}`}
              {staff && ` · ${formatDate(t.txnDate)}${t.createdByName ? ` · ${t.createdByName}` : ""}`}
            </div>
            {renderAction && <div className="mt-1">{renderAction(t)}</div>}
          </div>
          <div className={`text-sm whitespace-nowrap ${t.amountKobo < 0 ? "text-emerald-700" : ""}`}>
            {t.amountKobo < 0 ? "−" : "+"}
            {formatKobo(Math.abs(t.amountKobo))}
          </div>
        </li>
      ))}
    </ul>
  );
}
