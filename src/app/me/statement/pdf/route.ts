import { NextRequest } from "next/server";
import { requirePermission } from "@/server/auth/session";
import { renderStatementPdf } from "@/server/pdf/statement-pdf";
import { getStatement, normaliseRange } from "@/server/statements";

/** A member's own statement — the member id comes from the session, never the URL. */
export async function GET(req: NextRequest) {
  const user = await requirePermission("self.view");
  if (!user.memberId) return new Response("Not a member login", { status: 403 });
  const range = normaliseRange(req.nextUrl.searchParams.get("from") ?? undefined, req.nextUrl.searchParams.get("to") ?? undefined);
  const st = await getStatement(user.memberId, range);
  const pdf = await renderStatementPdf(st);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="statement-${st.member.memberNo}-${range.from}-to-${range.to}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
