import { NextRequest } from "next/server";
import { requirePermission } from "@/server/auth/session";
import { exportReport } from "@/server/report-export";
import { normaliseRange } from "@/server/statements";

export async function GET(req: NextRequest) {
  await requirePermission("report.view");
  const q = req.nextUrl.searchParams;
  const range = normaliseRange(q.get("from") ?? undefined, q.get("to") ?? undefined);
  const status = ["active", "suspended", "exited"].includes(q.get("status") ?? "") ? q.get("status")! : "all";
  const file = await exportReport(q.get("type") ?? "savings", { ...range, status, scheme: q.get("scheme") ?? "all" });
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
