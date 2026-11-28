import Link from "next/link";
import { notFound } from "next/navigation";
import { StatementRangeForm, StatementSummary } from "@/components/statement-view";
import { PageHeader } from "@/components/ui";
import { requirePermission } from "@/server/auth/session";
import { getMember } from "@/server/members";
import { getStatement, normaliseRange } from "@/server/statements";

export const metadata = { title: "Member statement" };

export default async function StaffStatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  await requirePermission("ledger.view");
  const id = Number((await params).id);
  const member = Number.isSafeInteger(id) ? await getMember(id) : null;
  if (!member) notFound();
  const sp = await searchParams;
  const range = normaliseRange(sp.from, sp.to);
  const st = await getStatement(id, range);
  return (
    <>
      <PageHeader
        title={`Statement — ${member.fullName}`}
        subtitle={member.memberNo}
        actions={<Link href={`/members/${id}`} className="btn-secondary">Back to member</Link>}
      />
      <div className="card mb-4 max-w-3xl">
        <StatementRangeForm from={range.from} to={range.to} pdfHref={`/members/${id}/statement/pdf?from=${range.from}&to=${range.to}`} />
      </div>
      <div className="max-w-3xl"><StatementSummary st={st} /></div>
    </>
  );
}
