import Link from "next/link";

const ITEMS = [
  { href: "/loans", label: "Applications" },
  { href: "/loans/accounts", label: "Loans being repaid" },
  { href: "/loans/payouts", label: "Payouts" },
  { href: "/loans/repayments", label: "Repayment uploads" },
  { href: "/loans/schemes", label: "Schemes" },
];

export function LoansNav({ current }: { current: string }) {
  return (
    <nav className="-mt-2 mb-5 flex flex-wrap gap-2">
      {ITEMS.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          className={`rounded-full px-3 py-1 text-sm ${current === i.href ? "bg-brand-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"}`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
