/** Excel export for the reports (same rows and totals as on screen). */
import ExcelJS from "exceljs";
import { formatPeriod, type Period } from "@/lib/period";
import { balancesReport, loansReport, savingsReport } from "./reports";
import { settings } from "./settings";

const NAIRA = '"₦"#,##0.00';
type Col = { header: string; key: string; width: number; money?: boolean };

function sheet(wb: ExcelJS.Workbook, name: string, title: string, cols: Col[], rows: Record<string, unknown>[], totals?: Record<string, unknown>) {
  const ws = wb.addWorksheet(name);
  ws.addRow([settings.coopName]).font = { bold: true, size: 13 };
  ws.addRow([title]).font = { bold: true };
  ws.addRow([]);
  const head = ws.addRow(cols.map((c) => c.header));
  head.font = { bold: true };
  head.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } }));
  const add = (r: Record<string, unknown>) => {
    const row = ws.addRow(cols.map((c) => (c.money && typeof r[c.key] === "number" ? (r[c.key] as number) / 100 : r[c.key] ?? null)));
    cols.forEach((c, i) => c.money && (row.getCell(i + 1).numFmt = NAIRA));
    return row;
  };
  rows.forEach(add);
  if (totals) add(totals).font = { bold: true };
  cols.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
  ws.views = [{ state: "frozen", ySplit: 4 }];
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols.length } };
  return ws;
}

export async function exportReport(type: string, p: { from: Period; to: Period; status: string; scheme: string }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Colowo";
  const range = `${formatPeriod(p.from)} – ${formatPeriod(p.to)}`;
  let name: string;
  if (type === "loans") {
    const r = await loansReport({ from: p.from, to: p.to, scheme: p.scheme });
    sheet(
      wb,
      "Loans",
      `Loans report · ${range}`,
      [
        { header: "Member no.", key: "memberNo", width: 12 },
        { header: "Name", key: "name", width: 28 },
        { header: "Loan", key: "loan", width: 24 },
        { header: "Paid out on", key: "disbursedOn", width: 12 },
        { header: "Received", key: "principal", width: 14, money: true },
        { header: "Total to repay", key: "total", width: 14, money: true },
        { header: "Repaid in period", key: "repaidInPeriod", width: 15, money: true },
        { header: "Repaid to date", key: "repaidToDate", width: 14, money: true },
        { header: "Owed at end", key: "owedAtEnd", width: 14, money: true },
        { header: "Behind (arrears)", key: "arrears", width: 14, money: true },
      ],
      r.rows,
      { name: `Total (${r.totals.loans} loans)`, principal: r.totals.principal, repaidInPeriod: r.totals.repaidInPeriod, owedAtEnd: r.totals.owedAtEnd, arrears: r.totals.arrears },
    );
    name = `loans-report-${p.from}-to-${p.to}`;
  } else if (type === "balances") {
    const r = await balancesReport({ asOf: p.to, status: p.status as never });
    sheet(
      wb,
      "Balances",
      `Total balances as at end of ${formatPeriod(p.to)} (savings and loans shown separately)`,
      [
        { header: "Member no.", key: "memberNo", width: 12 },
        { header: "Name", key: "name", width: 28 },
        { header: "Status", key: "status", width: 10 },
        { header: "Savings", key: "savings", width: 15, money: true },
        { header: "Loans owed", key: "loans", width: 15, money: true },
        { header: "Net (savings − loans)", key: "net", width: 18, money: true },
      ],
      r.rows,
      { name: `Total (${r.totals.members} members)`, savings: r.totals.savings, loans: r.totals.loans, net: r.totals.net },
    );
    name = `balances-${p.to}`;
  } else {
    const r = await savingsReport({ from: p.from, to: p.to, status: p.status as never });
    sheet(
      wb,
      "Savings by member",
      `Savings report · ${range}`,
      [
        { header: "Member no.", key: "memberNo", width: 12 },
        { header: "Name", key: "name", width: 28 },
        { header: "Status", key: "status", width: 10 },
        { header: "Opening", key: "opening", width: 14, money: true },
        { header: "Contributions", key: "contributions", width: 14, money: true },
        { header: "Withdrawals", key: "withdrawals", width: 13, money: true },
        { header: "Adjustments", key: "adjustments", width: 13, money: true },
        { header: "Earnings paid in", key: "dividends", width: 14, money: true },
        { header: "Closing", key: "closing", width: 14, money: true },
      ],
      r.rows,
      { name: `Total (${r.rows.length} members)`, ...r.totals },
    );
    sheet(
      wb,
      "By month",
      `Contributions by month · ${range}`,
      [
        { header: "Month", key: "month", width: 16 },
        { header: "Members contributing", key: "members", width: 20 },
        { header: "Contributions", key: "contributions", width: 16, money: true },
      ],
      r.monthly.map((m) => ({ month: formatPeriod(m.period), members: m.members, contributions: m.contributions })),
      { month: "Total", contributions: r.totals.contributions },
    );
    name = `savings-report-${p.from}-to-${p.to}`;
  }
  return { fileName: `${name}.xlsx`, content: Buffer.from(await wb.xlsx.writeBuffer()) };
}
