import { requirePermission } from "@/server/auth/session";
import { buildMemberTemplate } from "@/server/member-import";

export async function GET() {
  await requirePermission("member.manage");
  const t = await buildMemberTemplate();
  return new Response(new Uint8Array(t.content), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${t.fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
