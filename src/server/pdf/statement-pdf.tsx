/**
 * Member statement as a PDF (A4). Uses DejaVu Sans, bundled in assets/fonts,
 * because the built-in PDF fonts have no naira sign.
 */
import path from "node:path";
import React from "react"; // explicit, so scripts and tests (classic JSX) can render it too
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { formatDate, formatKobo } from "@/lib/format";
import { formatPeriod } from "@/lib/period";
import { settings } from "../settings";
import type { Statement } from "../statements";

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  const dir = path.join(process.cwd(), "assets", "fonts");
  Font.register({
    family: "DejaVu",
    fonts: [
      { src: path.join(dir, "DejaVuSans.ttf") },
      { src: path.join(dir, "DejaVuSans-Bold.ttf"), fontWeight: "bold" },
    ],
  });
  Font.registerHyphenationCallback((w) => [w]); // don't split words
  fontsReady = true;
}

const green = "#065f46";
const s = StyleSheet.create({
  page: { fontFamily: "DejaVu", fontSize: 9, padding: 36, paddingBottom: 48, color: "#0f172a" },
  coop: { fontSize: 13, fontWeight: "bold", color: green },
  h1: { fontSize: 11, fontWeight: "bold", marginTop: 2 },
  muted: { color: "#64748b" },
  section: { marginTop: 16 },
  h2: { fontSize: 10.5, fontWeight: "bold", marginBottom: 6, color: green },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#e2e8f0", paddingVertical: 3 },
  head: { flexDirection: "row", backgroundColor: "#f1f5f9", paddingVertical: 4, fontWeight: "bold" },
  summary: { flexDirection: "row", flexWrap: "wrap", borderWidth: 0.5, borderColor: "#cbd5e1", padding: 6 },
  sumCell: { width: "33.33%", paddingVertical: 3 },
  sumLabel: { color: "#64748b", fontSize: 8 },
  sumValue: { fontSize: 10, fontWeight: "bold" },
  right: { textAlign: "right" },
  footer: { position: "absolute", bottom: 20, left: 36, right: 36, flexDirection: "row", justifyContent: "space-between", fontSize: 7.5, color: "#94a3b8" },
});

const SAV_LABEL: Record<string, string> = {
  contribution: "Contribution",
  withdrawal: "Withdrawal",
  adjustment: "Adjustment",
  reversal: "Reversal",
  migrated_opening: "Opening balance",
  dividend: "Earnings payout",
};
const LOAN_LABEL: Record<string, string> = { disbursement: "Paid out", interest: "Interest", repayment: "Repayment", adjustment: "Adjustment", reversal: "Reversal", migrated_opening: "Opening balance" };

function Summary({ items }: { items: [string, string][] }) {
  return (
    <View style={s.summary}>
      {items.map(([k, v]) => (
        <View key={k} style={s.sumCell}>
          <Text style={s.sumLabel}>{k}</Text>
          <Text style={s.sumValue}>{v}</Text>
        </View>
      ))}
    </View>
  );
}

function Table({ cols, rows }: { cols: { label: string; width: string; right?: boolean }[]; rows: string[][] }) {
  return (
    <View>
      <View style={s.head} fixed>
        {cols.map((c) => <Text key={c.label} style={[{ width: c.width, paddingHorizontal: 3 }, c.right ? s.right : {}]}>{c.label}</Text>)}
      </View>
      {rows.map((r, i) => (
        <View key={i} style={s.row} wrap={false}>
          {r.map((v, j) => <Text key={j} style={[{ width: cols[j].width, paddingHorizontal: 3 }, cols[j].right ? s.right : {}]}>{v}</Text>)}
        </View>
      ))}
    </View>
  );
}

function StatementDoc({ st }: { st: Statement }) {
  const range = `${formatPeriod(st.range.from)} – ${formatPeriod(st.range.to)}`;
  return (
    <Document title={`Statement ${st.member.memberNo} ${st.range.from} to ${st.range.to}`} author={settings.coopName}>
      <Page size="A4" style={s.page}>
        <Text style={s.coop}>{settings.coopName}</Text>
        <Text style={s.h1}>Member statement · {range}</Text>
        <View style={{ marginTop: 8, flexDirection: "row", justifyContent: "space-between" }}>
          <View>
            <Text style={{ fontWeight: "bold" }}>{st.member.fullName}</Text>
            <Text style={s.muted}>Member no. {st.member.memberNo}{st.member.employeeNo ? ` · Employment no. ${st.member.employeeNo}` : ""}</Text>
          </View>
          <Text style={s.muted}>Issued {formatDate(st.generatedOn)}</Text>
        </View>

        <View style={s.section}>
          <Text style={s.h2}>Savings</Text>
          <Summary
            items={[
              [`Balance at start (${formatPeriod(st.range.from)})`, formatKobo(st.savings.openingKobo)],
              ["Contributions", formatKobo(st.savings.contributionsKobo)],
              ["Withdrawals", formatKobo(st.savings.withdrawalsKobo)],
              ["Adjustments", formatKobo(st.savings.adjustmentsKobo)],
              ["Earnings paid into savings", formatKobo(st.savings.dividendsKobo)],
              [`Balance at end (${formatPeriod(st.range.to)})`, formatKobo(st.savings.closingKobo)],
            ]}
          />
          <View style={{ marginTop: 8 }}>
            {st.savings.lines.length ? (
              <Table
                cols={[{ label: "Month", width: "20%" }, { label: "Type", width: "20%" }, { label: "Details", width: "40%" }, { label: "Amount", width: "20%", right: true }]}
                rows={st.savings.lines.map((l) => [formatPeriod(l.period), SAV_LABEL[l.type] ?? l.type, l.narration ?? "", formatKobo(l.amountKobo)])}
              />
            ) : (
              <Text style={s.muted}>No savings transactions in this period.</Text>
            )}
          </View>
        </View>

        {st.earnings.length > 0 && (
          <View style={s.section} wrap={false}>
            <Text style={s.h2}>Earnings on savings</Text>
            <Table
              cols={[{ label: "Year", width: "25%" }, { label: "Computed earnings", width: "25%", right: true }, { label: "Declared payout", width: "25%", right: true }, { label: "Note", width: "25%" }]}
              rows={st.earnings.map((y) => [
                String(y.year),
                formatKobo(y.earningsKobo),
                y.declaredPayoutKobo !== null ? formatKobo(y.declaredPayoutKobo) : "—",
                y.inProgress ? "Year to date" : y.declaredPayoutKobo !== null ? `${Number(y.declaredPercent)}% paid` : "Not yet declared",
              ])}
            />
            <Text style={[s.muted, { marginTop: 4, fontSize: 7.5 }]}>Earnings are worked out monthly on the running savings balance; the cooperative declares each year what percentage is paid.</Text>
          </View>
        )}

        <View style={s.section}>
          <Text style={s.h2}>Loans</Text>
          {st.loans.length ? (
            st.loans.map((l) => (
              <View key={l.account.id} style={{ marginBottom: 10 }} wrap={false}>
                <Text style={{ fontWeight: "bold", marginBottom: 4 }}>
                  {l.schemeName ?? `${l.account.loanType[0].toUpperCase()}${l.account.loanType.slice(1)} loan`} · paid out {formatDate(l.account.disbursedOn)} · {formatKobo(l.account.principalKobo)}
                  {l.account.status === "completed" ? " · fully repaid" : ""}
                </Text>
                <Summary
                  items={[
                    ["Owed at start", formatKobo(Math.max(0, l.openingOwedKobo))],
                    ["Paid out + interest", formatKobo(l.paidOutKobo + l.interestKobo)],
                    ["Repaid in period", formatKobo(l.repaidKobo)],
                    ["Owed at end", formatKobo(Math.max(0, l.closingOwedKobo))],
                    ["Monthly instalment", formatKobo(l.account.instalmentKobo)],
                    ["Total to repay", formatKobo(l.account.totalKobo)],
                  ]}
                />
                {l.lines.length > 0 && (
                  <View style={{ marginTop: 4 }}>
                    <Table
                      cols={[{ label: "Month", width: "20%" }, { label: "Type", width: "20%" }, { label: "Reference", width: "40%" }, { label: "Amount", width: "20%", right: true }]}
                      rows={l.lines.map((t) => [formatPeriod(t.period), LOAN_LABEL[t.type] ?? t.type, t.reference ?? t.narration ?? "", `${t.amountKobo < 0 ? "−" : "+"}${formatKobo(Math.abs(t.amountKobo))}`])}
                    />
                  </View>
                )}
              </View>
            ))
          ) : (
            <Text style={s.muted}>No loans in this period.</Text>
          )}
          <Text style={[s.muted, { fontSize: 7.5 }]}>Loans are shown separately and are not deducted from savings.</Text>
        </View>

        <View style={s.footer} fixed>
          <Text>{st.member.memberNo} · {range} · If anything looks wrong, contact the finance office.</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderStatementPdf(st: Statement): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<StatementDoc st={st} />);
}
