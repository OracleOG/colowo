/** Staff roles as shown in the Users screen (shared by server pages and client forms). */
export const ROLE_OPTIONS = [
  { code: "admin", name: "Admin", hint: "Everything, including members, logins, payouts and the audit log" },
  { code: "finance_officer", name: "Finance officer", hint: "Bank imports, savings entries, loans for members, reports" },
  { code: "loan_officer", name: "Loan officer", hint: "Loans for members, payouts, repayments, reports" },
  { code: "loan_approver", name: "Loan approver", hint: "Loan offers and schemes, reports" },
  { code: "viewer", name: "Viewer", hint: "Read-only: register, ledgers, reports, audit log" },
];

export const roleName = (code: string) => ROLE_OPTIONS.find((r) => r.code === code)?.name ?? (code === "member" ? "Member" : code);
