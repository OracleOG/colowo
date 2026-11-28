/**
 * Committee / finance reports. Every figure comes straight from the ledgers,
 * so totals always reconcile with members' own balances.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { Member } from "@/db/schema";
import { todayLagos } from "@/lib/format";
import { periodOf, type Period } from "@/lib/period";
import { loanPosition } from "./loans/ledger";

type StatusFilter = Member["status"] | "all";
const statusSql = (status: StatusFilter) => (status === "all" ? sql`true` : sql`m.status = ${status}`);
const n = (v: unknown) => Number(v ?? 0);

/* ---------------------------- savings ---------------------------- */

export async function savingsReport(opts: { from: Period; to: Period; status: StatusFilter }) {
  const { from, to } = opts;
  const r = await db.execute<Record<string, string>>(sql`
    select m.id, m.member_no, m.full_name, m.status,
      coalesce(sum(s.amount_kobo) filter (where s.period < ${from}), 0) as opening,
      coalesce(sum(s.amount_kobo) filter (where s.period between ${from} and ${to}
        and coalesce(o.type, s.type) in ('contribution','migrated_opening')), 0) as contributions,
      coalesce(sum(s.amount_kobo) filter (where s.period between ${from} and ${to} and coalesce(o.type, s.type) = 'withdrawal'), 0) as withdrawals,
      coalesce(sum(s.amount_kobo) filter (where s.period between ${from} and ${to} and coalesce(o.type, s.type) = 'adjustment'), 0) as adjustments,
      coalesce(sum(s.amount_kobo) filter (where s.period between ${from} and ${to} and coalesce(o.type, s.type) = 'dividend'), 0) as dividends,
      coalesce(sum(s.amount_kobo) filter (where s.period <= ${to}), 0) as closing
    from members m
    left join savings_transactions s on s.member_id = m.id
    left join savings_transactions o on o.id = s.reverses_id
    where ${statusSql(opts.status)}
    group by m.id
    order by m.member_no`);
  const rows = r.rows
    .map((x) => ({
      memberId: n(x.id),
      memberNo: x.member_no,
      name: x.full_name,
      status: x.status as Member["status"],
      opening: n(x.opening),
      contributions: n(x.contributions),
      withdrawals: n(x.withdrawals),
      adjustments: n(x.adjustments),
      dividends: n(x.dividends),
      closing: n(x.closing),
    }))
    .filter((x) => x.opening || x.closing || x.contributions || x.withdrawals || x.adjustments || x.dividends);

  // Cooperative-wide contributions per month in the range.
  const monthly = await db.execute<{ period: string; contributions: string; members: string }>(sql`
    select s.period, sum(s.amount_kobo) as contributions, count(distinct s.member_id) as members
    from savings_transactions s
    left join savings_transactions o on o.id = s.reverses_id
    join members m on m.id = s.member_id
    where s.period between ${from} and ${to} and coalesce(o.type, s.type) in ('contribution','migrated_opening') and ${statusSql(opts.status)}
    group by s.period order by s.period`);

  const total = (k: keyof (typeof rows)[number]) => rows.reduce((s, x) => s + (x[k] as number), 0);
  return {
    rows,
    totals: {
      opening: total("opening"),
      contributions: total("contributions"),
      withdrawals: total("withdrawals"),
      adjustments: total("adjustments"),
      dividends: total("dividends"),
      closing: total("closing"),
    },
    monthly: monthly.rows.map((m) => ({ period: m.period, contributions: n(m.contributions), members: n(m.members) })),
  };
}

/* ---------------------------- loans ---------------------------- */

export async function loansReport(opts: { from: Period; to: Period; scheme: string }) {
  const { from, to } = opts;
  const schemeFilter =
    opts.scheme === "general" ? sql`la.scheme_id is null` : opts.scheme && opts.scheme !== "all" ? sql`la.scheme_id = ${Number(opts.scheme)}` : sql`true`;
  const r = await db.execute<Record<string, string>>(sql`
    select la.id, la.application_id, la.loan_type, la.status, la.disbursed_on, la.principal_kobo, la.interest_kobo, la.total_kobo,
      la.instalment_kobo, la.tenure_months, la.first_repayment_period,
      m.member_no, m.full_name, ls.name as scheme_name,
      coalesce(sum(t.amount_kobo) filter (where t.period <= ${to}), 0) as owed_at_end,
      coalesce(-sum(t.amount_kobo) filter (where t.period between ${from} and ${to} and t.type in ('repayment','reversal')), 0) as repaid_in_period,
      coalesce(sum(t.amount_kobo) filter (where t.period between ${from} and ${to} and t.type = 'interest'), 0) as interest_in_period,
      coalesce(sum(t.amount_kobo) filter (where t.period between ${from} and ${to} and t.type = 'disbursement'), 0) as paid_out_in_period
    from loan_accounts la
    join members m on m.id = la.member_id
    left join loan_schemes ls on ls.id = la.scheme_id
    left join loan_transactions t on t.loan_id = la.id
    where to_char(la.disbursed_on, 'YYYY-MM') <= ${to} and ${schemeFilter}
    group by la.id, m.member_no, m.full_name, ls.name
    order by la.disbursed_on, la.id`);
  const rows = r.rows.map((x) => {
    const owed = n(x.owed_at_end);
    const pos = loanPosition(
      { totalKobo: n(x.total_kobo), instalmentKobo: n(x.instalment_kobo), tenureMonths: n(x.tenure_months), firstRepaymentPeriod: x.first_repayment_period },
      owed,
      to,
    );
    return {
      loanId: n(x.id),
      applicationId: n(x.application_id),
      memberNo: x.member_no,
      name: x.full_name,
      loan: x.scheme_name ?? `General — ${x.loan_type}`,
      disbursedOn: x.disbursed_on,
      principal: n(x.principal_kobo),
      total: n(x.total_kobo),
      paidOutInPeriod: n(x.paid_out_in_period),
      interestInPeriod: n(x.interest_in_period),
      repaidInPeriod: n(x.repaid_in_period),
      repaidToDate: n(x.total_kobo) - owed,
      owedAtEnd: owed,
      arrears: pos.arrearsKobo,
      completed: owed <= 0,
    };
  });
  const total = (k: keyof (typeof rows)[number]) => rows.reduce((s, x) => s + (x[k] as number), 0);
  return {
    rows,
    totals: {
      loans: rows.length,
      active: rows.filter((x) => !x.completed).length,
      principal: total("principal"),
      paidOutInPeriod: total("paidOutInPeriod"),
      interestInPeriod: total("interestInPeriod"),
      repaidInPeriod: total("repaidInPeriod"),
      owedAtEnd: rows.reduce((s, x) => s + Math.max(0, x.owedAtEnd), 0),
      arrears: total("arrears"),
      inArrears: rows.filter((x) => x.arrears > 0).length,
    },
  };
}

/* ---------------------------- total balances (audit view) ---------------------------- */

export async function balancesReport(opts: { asOf: Period; status: StatusFilter }) {
  const { asOf } = opts;
  const r = await db.execute<Record<string, string>>(sql`
    select m.id, m.member_no, m.full_name, m.status,
      coalesce((select sum(s.amount_kobo) from savings_transactions s where s.member_id = m.id and s.period <= ${asOf}), 0) as savings,
      coalesce((select sum(t.amount_kobo) from loan_transactions t where t.member_id = m.id and t.period <= ${asOf}), 0) as loans
    from members m
    where ${statusSql(opts.status)}
    order by m.member_no`);
  const rows = r.rows
    .map((x) => ({ memberId: n(x.id), memberNo: x.member_no, name: x.full_name, status: x.status, savings: n(x.savings), loans: Math.max(0, n(x.loans)) }))
    .map((x) => ({ ...x, net: x.savings - x.loans }))
    .filter((x) => x.savings || x.loans);
  const year = asOf.slice(0, 4);
  const income = await db.execute<{ loan_interest: string; dividends: string }>(sql`
    select
      (select coalesce(sum(amount_kobo), 0) from loan_transactions where type = 'interest' and period between ${year + "-01"} and ${asOf}) as loan_interest,
      (select coalesce(sum(total_payout_kobo), 0) from dividend_runs where status = 'posted' and year = ${Number(year)} - 1) as dividends`);
  return {
    rows,
    totals: {
      savings: rows.reduce((s, x) => s + x.savings, 0),
      loans: rows.reduce((s, x) => s + x.loans, 0),
      net: rows.reduce((s, x) => s + x.net, 0),
      members: rows.length,
      membersWithLoans: rows.filter((x) => x.loans > 0).length,
    },
    income: { year, loanInterestKobo: n(income.rows[0].loan_interest), lastYearPayoutKobo: n(income.rows[0].dividends) },
  };
}

export const currentPeriod = () => periodOf(todayLagos());
