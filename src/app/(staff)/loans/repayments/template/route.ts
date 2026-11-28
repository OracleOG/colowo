import { requirePermission } from "@/server/auth/session";
import { buildRepaymentTemplate } from "@/server/loans/repayment-upload";

export async function GET() {
  await requirePermission("loan.manage");
  const t = await buildRepaymentTemplate();
  return new Response(new Uint8Array(t.content), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${t.fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
