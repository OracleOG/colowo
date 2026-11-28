import { NextRequest } from "next/server";
import { requirePermission } from "@/server/auth/session";
import { renderStatementPdf } from "@/server/pdf/statement-pdf";
import { getStatement, normaliseRange } from "@/server/statements";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await requirePermission("ledger.view");
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) return new Response("Not found", { status: 404 });
  const range = normaliseRange(req.nextUrl.searchParams.get("from") ?? undefined, req.nextUrl.searchParams.get("to") ?? undefined);
  const st = await getStatement(id, range);
  const pdf = await renderStatementPdf(st);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="statement-${st.member.memberNo}-${range.from}-to-${range.to}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
