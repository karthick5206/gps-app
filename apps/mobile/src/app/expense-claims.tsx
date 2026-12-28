import { ExpenseClaims } from '@/features/jobs/ExpenseClaims';

/** Expense claims for companies with the Expense claims add-on only (no Field jobs). */
export default function ExpenseClaimsScreen() {
  return <ExpenseClaims base="/expense-claims" perm="expense_claims" />;
}
