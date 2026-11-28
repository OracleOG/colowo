import { requirePermission } from "@/server/auth/session";
import { buildPayoutSheet } from "@/server/loans/payouts";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  await requirePermission("loan.manage");
  const sheet = await buildPayoutSheet(Number((await params).id));
  if (!sheet) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(sheet.content), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${sheet.fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
