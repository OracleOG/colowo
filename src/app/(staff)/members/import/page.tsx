import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { requirePermission } from "@/server/auth/session";
import { listMemberImports } from "@/server/member-import";
import { uploadMembersAction } from "./actions";
import { UploadMembersForm } from "./forms";

export const metadata = { title: "Upload members" };

export default async function MemberImportPage() {
  await requirePermission("member.manage");
  const uploads = await listMemberImports();
  return (
    <>
      <PageHeader
        title="Upload members from Excel"
        subtitle="For adding many members at once — for example when moving the register over from the old workbooks."
        actions={<Link href="/members" className="btn-secondary">Back to members</Link>}
      />
      <section className="card mb-6 max-w-2xl space-y-4">
        <div>
          <h2 className="font-semibold">1. Download the template</h2>
          <p className="mb-2 text-sm text-slate-600">One row per member. Full name and date joined are required; the employment number is needed for payroll deductions to find them.</p>
          <a href="/members/import/template" download className="btn-secondary">Download template (.xlsx)</a>
        </div>
        <div className="border-t border-slate-100 pt-4">
          <h2 className="mb-2 font-semibold">2. Upload it</h2>
          <UploadMembersForm action={uploadMembersAction} />
        </div>
      </section>
      {uploads.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>#</th><th>File</th><th className="text-right">Rows</th><th className="text-right">Added</th><th>Status</th><th>Uploaded</th></tr></thead>
            <tbody>
              {uploads.map(({ batch: b, uploadedByName, rows }) => (
                <tr key={b.id} className="hover:bg-slate-50">
                  <td><Link href={`/members/import/${b.id}`} className="text-brand-700 hover:underline">#{b.id}</Link></td>
                  <td>{b.fileName}</td>
                  <td className="text-right">{rows}</td>
                  <td className="text-right">{b.createdCount}</td>
                  <td>{b.status === "in_review" ? "In review" : b.status === "committed" ? "Added" : "Cancelled"}</td>
                  <td className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(b.createdAt)} · {uploadedByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
