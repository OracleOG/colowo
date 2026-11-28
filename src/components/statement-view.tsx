import { formatKobo } from "@/lib/format";
import { formatPeriod } from "@/lib/period";
import type { Statement } from "@/server/statements";

/** Period picker shared by member and staff statement pages. */
export function StatementRangeForm({ from, to, pdfHref }: { from: string; to: string; pdfHref: string }) {
  return (
    <form className="flex flex-wrap items-end gap-2">
      <div>
        <label className="label" htmlFor="from">From</label>
        <input id="from" name="from" type="month" defaultValue={from} className="input w-auto" />
      </div>
      <div>
        <label className="label" htmlFor="to">To</label>
        <input id="to" name="to" type="month" defaultValue={to} className="input w-auto" />
      </div>
      <button className="btn-secondary">Show</button>
      <a href={pdfHref} className="btn-primary">Download PDF</a>
    </form>
  );
}

function Line({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <dt className="text-slate-500">{k}</dt>
      <dd className={strong ? "font-semibold" : ""}>{v}</dd>
    </div>
  );
}

export function StatementSummary({ st }: { st: Statement }) {
  const { savings } = st;
  return (
    <div className="space-y-4">
      <section className="card">
        <h2 className="mb-2 font-semibold">Savings</h2>
        <dl className="divide-y divide-slate-100">
          <Line k={`Balance at start of ${formatPeriod(st.range.from)}`} v={formatKobo(savings.openingKobo)} />
          <Line k="Contributions" v={formatKobo(savings.contributionsKobo)} />
          {savings.withdrawalsKobo !== 0 && <Line k="Withdrawals" v={formatKobo(savings.withdrawalsKobo)} />}
          {savings.adjustmentsKobo !== 0 && <Line k="Adjustments" v={formatKobo(savings.adjustmentsKobo)} />}
          {savings.dividendsKobo !== 0 && <Line k="Earnings paid into savings" v={formatKobo(savings.dividendsKobo)} />}
          <Line k={`Balance at end of ${formatPeriod(st.range.to)}`} v={formatKobo(savings.closingKobo)} strong />
        </dl>
        <p className="mt-2 text-xs text-slate-500">{savings.lines.length} transaction{savings.lines.length === 1 ? "" : "s"} in this period — all listed in the PDF.</p>
      </section>
      {st.earnings.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-semibold">Earnings</h2>
          <dl className="divide-y divide-slate-100">
            {st.earnings.map((y) => (
              <Line
                key={y.year}
                k={`${y.year}${y.inProgress ? " (to date)" : ""}`}
                v={`${formatKobo(y.earningsKobo)}${y.declaredPayoutKobo !== null ? ` · paid ${formatKobo(y.declaredPayoutKobo)}` : ""}`}
              />
            ))}
          </dl>
        </section>
      )}
      <section className="card">
        <h2 className="mb-2 font-semibold">Loans</h2>
        {st.loans.length ? (
          <ul className="divide-y divide-slate-100">
            {st.loans.map((l) => (
              <li key={l.account.id} className="py-2 text-sm">
                <div className="font-medium">{l.schemeName ?? `${l.account.loanType[0].toUpperCase()}${l.account.loanType.slice(1)} loan`} · {formatKobo(l.account.principalKobo)}</div>
                <div className="text-slate-600">
                  Owed at start {formatKobo(Math.max(0, l.openingOwedKobo))} · repaid {formatKobo(l.repaidKobo)} · owed at end{" "}
                  <strong>{formatKobo(Math.max(0, l.closingOwedKobo))}</strong>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No loans in this period.</p>
        )}
      </section>
    </div>
  );
}
