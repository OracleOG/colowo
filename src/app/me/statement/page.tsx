import { redirect } from "next/navigation";
import { MemberShell } from "@/components/member-shell";
import { StatementRangeForm, StatementSummary } from "@/components/statement-view";
import { requirePermission } from "@/server/auth/session";
import { getStatement, normaliseRange } from "@/server/statements";

export const metadata = { title: "My statement" };

export default async function MemberStatementPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await requirePermission("self.view");
  if (!user.memberId) redirect("/");
  const sp = await searchParams;
  const range = normaliseRange(sp.from, sp.to);
  const st = await getStatement(user.memberId, range);
  return (
    <MemberShell back={{ href: "/me", label: "My account" }}>
      <h1 className="mb-3 text-xl font-semibold">My statement</h1>
      <div className="card mb-4">
        <StatementRangeForm from={range.from} to={range.to} pdfHref={`/me/statement/pdf?from=${range.from}&to=${range.to}`} />
      </div>
      <StatementSummary st={st} />
    </MemberShell>
  );
}
