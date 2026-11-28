/**
 * How one member's single payroll deduction is split across ledgers.
 *
 * The Kaduna payroll file gives ONE amount per member. Rule (default, [CONFIRM]
 * with the cooperative — DATA_DESIGN.md §6 Q2): loan instalments that are due
 * this month come first (regular, then commodity, then special; oldest first),
 * each capped at what's still owed; whatever is left goes to savings.
 * Set PAYROLL_ALLOCATION=savings_only to put everything into savings.
 * Keep every allocation rule in this module.
 */
import type { DueLoan } from "../loans/ledger";
import { settings } from "../settings";

export type Allocation =
  | { ledger: "savings"; amountKobo: number }
  | { ledger: "loan"; loanId: number; amountKobo: number };

export function allocateDeduction(amountKobo: number, dueLoans: DueLoan[] = []): Allocation[] {
  const out: Allocation[] = [];
  let left = amountKobo;
  if (settings.payrollAllocation === "loan_first") {
    for (const loan of dueLoans) {
      if (left <= 0) break;
      const take = Math.min(left, loan.instalmentKobo, loan.owedKobo);
      if (take > 0) {
        out.push({ ledger: "loan", loanId: loan.loanId, amountKobo: take });
        left -= take;
      }
    }
  }
  if (left > 0) out.push({ ledger: "savings", amountKobo: left });
  return out;
}
