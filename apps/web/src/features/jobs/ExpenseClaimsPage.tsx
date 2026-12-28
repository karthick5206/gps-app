import { useTranslation } from 'react-i18next';
import { PageHeader } from '@/components/page-header';
import { getReportTimeZone, todayInZone } from '@/features/reports/report-time';
import { ExpensesTab } from './ExpensesTab';

/** Expense claims for companies with the Expense claims add-on (no Field jobs): same screen as Field jobs → Expenses. */
export function ExpenseClaimsPage() {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      <PageHeader title={t('Expense claims')} description={t('Staff claim money they spent for work from the Tracker app, with a bill photo. Approve, then mark paid.')} />
      <ExpensesTab today={todayInZone(getReportTimeZone())} base="/expense-claims" perm="expense_claims" />
    </div>
  );
}
