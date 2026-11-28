import { requireUser } from "@/server/auth/session";
import { exportRun } from "@/server/dividends";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!user.permissions.has("interest.run") && !user.permissions.has("interest.post") && !user.permissions.has("report.view")) {
    return new Response("Forbidden", { status: 403 });
  }
  const file = await exportRun(Number((await params).id));
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
