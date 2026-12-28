import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  STAFF_EXPENSE_CATEGORY_LABELS,
  STAFF_EXPENSE_FLAG_LABELS,
  STAFF_EXPENSE_PAY_METHOD_LABELS,
  STAFF_EXPENSE_PAY_METHODS,
  STAFF_EXPENSE_STATUS_LABELS,
  type StaffExpenseDto,
  type StaffExpensePayMethod,
  type StaffExpenseStatus,
  type StaffExpenseSummaryDto,
} from '@veetracer/shared';
import { ChevronLeftIcon, ChevronRightIcon, ReceiptIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, Pill, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { localToday } from '@/features/attendance/attendance-format';
import { api, errorMessage } from '@/lib/api';
import { apiUrl } from '@/lib/config';
import { session } from '@/lib/session';
import { SPACE, useColors } from '@/lib/theme';

type View_ = 'PENDING' | 'APPROVED' | 'HISTORY';
const COLOR: Record<StaffExpenseStatus, string> = { PENDING: '#d97706', APPROVED: '#059669', PAID: '#2563eb', REJECTED: '#e11d48' };
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const monthRange = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}` };
};
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
};
const monthLabel = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const KEY = 'expense-claims';

function authHeaders(): Record<string, string> {
  const token = session.getAccessToken();
  const company = session.getCompanyId();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(company ? { 'X-Company-Id': company } : {}) };
}

/**
 * Expense claims for the admin: To approve (big bill, Approve / Reject), To pay (pay a person in one go), History
 * (month totals per person, every claim with who and how it was paid). base = '/jobs/expenses' (Field jobs) or
 * '/expense-claims' (Expense claims add-on).
 */
export function ExpenseClaims({ header, base, perm }: { header?: ReactNode; base: string; perm: 'jobs' | 'expense_claims' }) {
  const { t } = useTranslation();
  const c = useColors();
  const { can } = useAuth();
  const canApprove = can(perm, 'approve');
  const [month, setMonth] = useState(localToday().slice(0, 7));
  const [view, setView] = useState<View_>('PENDING');
  const { from, to } = monthRange(month);
  const q = useQuery({ queryKey: [KEY, base, from, to], queryFn: ({ signal }) => api.get<StaffExpenseDto[]>(base, { from, to }, signal), refetchInterval: 60_000 });
  const sq = useQuery({ queryKey: [KEY, base, 'summary', from, to], queryFn: ({ signal }) => api.get<StaffExpenseSummaryDto>(`${base}/summary`, { from, to }, signal), enabled: view === 'HISTORY' });
  const all = q.data ?? [];
  const of = (s: StaffExpenseStatus) => all.filter((x) => x.status === s);
  const sum = (rows: StaffExpenseDto[]) => rows.reduce((n, x) => n + x.amount, 0);
  const options = [
    { value: 'PENDING' as const, label: t('To approve'), count: of('PENDING').length },
    { value: 'APPROVED' as const, label: t('To pay'), count: of('APPROVED').length },
    { value: 'HISTORY' as const, label: t('History') },
  ];
  const top = (
    <View style={{ gap: SPACE.md }}>
      {header}
      <View style={styles.month}>
        <Pressable accessibilityLabel={t('Previous month')} onPress={() => setMonth(shiftMonth(month, -1))} hitSlop={10}>
          <ChevronLeftIcon color={c.foreground} size={22} />
        </Pressable>
        <Text weight="700">{monthLabel(month)}</Text>
        <Pressable accessibilityLabel={t('Next month')} onPress={() => month < localToday().slice(0, 7) && setMonth(shiftMonth(month, 1))} hitSlop={10}>
          <ChevronRightIcon color={month < localToday().slice(0, 7) ? c.foreground : c.border} size={22} />
        </Pressable>
      </View>
      <Chips options={options} value={view} onChange={setView} />
      {view !== 'HISTORY' && all.length > 0 && (
        <Text size="sm" tone="muted">
          {view === 'PENDING' ? t('{{a}} waiting for you', { a: inr(sum(of('PENDING'))) }) : t('{{a}} approved, not paid yet', { a: inr(sum(of('APPROVED'))) })}
        </Text>
      )}
      {q.isError && <ErrorBanner message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
      {q.isPending && <ActivityIndicator />}
    </View>
  );
  const refresh = <RefreshControl refreshing={q.isRefetching} onRefresh={() => void (q.refetch(), sq.refetch())} colors={[c.primary]} />;

  if (view === 'HISTORY') {
    return (
      <FlatList
        data={sq.data?.rows ?? []}
        keyExtractor={(r) => r.objectId}
        contentContainerStyle={styles.list}
        refreshControl={refresh}
        ListHeaderComponent={
          <View style={{ gap: SPACE.md }}>
            {top}
            {sq.data && (
              <View style={[styles.sum, { backgroundColor: c.primary }]}>
                <Text style={styles.sumBig}>{t('{{a}} claimed', { a: inr(sq.data.totals.claimed) })}</Text>
                <Text style={styles.sumSmall}>{[t('{{a}} paid', { a: inr(sq.data.totals.paid) }), t('{{a}} to pay', { a: inr(sq.data.totals.toPay) }), t('{{a}} waiting', { a: inr(sq.data.totals.pending) })].join('   ·   ')}</Text>
              </View>
            )}
            {sq.isPending && <ActivityIndicator />}
          </View>
        }
        ListEmptyComponent={sq.isPending ? undefined : <EmptyState icon={ReceiptIcon} title={t('No expense claims this month')} />}
        renderItem={({ item }) => <PersonHistory row={item} claims={all.filter((x) => x.objectId === item.objectId)} />}
      />
    );
  }

  type Item = { kind: 'claim'; x: StaffExpenseDto } | { kind: 'person'; g: Group };
  const items: Item[] = view === 'PENDING' ? of('PENDING').map((x) => ({ kind: 'claim', x })) : groups(of('APPROVED')).map((g) => ({ kind: 'person', g }));
  return (
    <FlatList
      data={items}
      keyExtractor={(i) => (i.kind === 'person' ? i.g.objectId : i.x.id)}
      contentContainerStyle={styles.list}
      refreshControl={refresh}
      ListHeaderComponent={top}
      ListEmptyComponent={
        q.isPending || q.isError ? undefined : (
          <EmptyState icon={ReceiptIcon} title={view === 'PENDING' ? t('Nothing waiting for approval') : t('Nothing approved waiting to be paid')} description={t('Staff send claims with a bill photo from the Tracker app.')} />
        )
      }
      renderItem={({ item }) => (item.kind === 'person' ? <PayCard g={item.g} base={base} from={from} to={to} canApprove={canApprove} /> : <ApproveCard x={item.x} base={base} canApprove={canApprove} />)}
    />
  );
}

type Group = { objectId: string; name: string; items: StaffExpenseDto[] };

function groups(rows: StaffExpenseDto[]): Group[] {
  const m = new Map<string, StaffExpenseDto[]>();
  for (const r of rows) m.set(r.objectId, [...(m.get(r.objectId) ?? []), r]);
  return [...m.entries()].map(([objectId, items]) => ({ objectId, name: items[0].name ?? '—', items }));
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: [KEY] });
    void qc.invalidateQueries({ queryKey: ['jobs', 'expenses'] });
  };
}

function Flags({ x }: { x: StaffExpenseDto }) {
  const { t } = useTranslation();
  if (!x.flags?.length) return null;
  return (
    <View style={styles.row}>
      {x.flags.map((f) => (
        <Pill key={f} label={t(STAFF_EXPENSE_FLAG_LABELS[f])} color={f === 'NO_BILL' ? '#e11d48' : '#d97706'} />
      ))}
    </View>
  );
}

/** One waiting claim, bill photo large, Approve / Reject with a reason. */
function ApproveCard({ x, base, canApprove }: { x: StaffExpenseDto; base: string; canApprove: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const refresh = useRefresh();
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState('');
  const decide = useMutation({
    mutationFn: (v: { status: 'APPROVED' | 'REJECTED'; note?: string }) => api.put(`${base}/${x.id}/decision`, v),
    onSuccess: () => (setRejecting(false), setWhy(''), refresh()),
    onError: (e) => Alert.alert(t('Could not save'), errorMessage(e)),
  });
  return (
    <Card style={{ gap: SPACE.sm }}>
      <View style={styles.row}>
        <Text weight="700" style={{ flex: 1 }}>
          {x.name ?? '—'}
        </Text>
        <Text weight="700" size="lg">
          {inr(x.amount)}
        </Text>
      </View>
      <Text size="sm" tone="muted">
        {[t(STAFF_EXPENSE_CATEGORY_LABELS[x.category]), dayLabel(x.day), x.jobNumber ? t('Job {{n}}', { n: x.jobNumber }) : null].filter(Boolean).join(' · ')}
      </Text>
      <Flags x={x} />
      {x.hasPhoto ? (
        <Image source={{ uri: `${apiUrl()}${base}/${x.id}/photo`, headers: authHeaders() }} style={[styles.bill, { backgroundColor: c.muted }]} resizeMode="contain" />
      ) : (
        <View style={[styles.noBill, { backgroundColor: c.muted }]}>
          <Text tone="muted">{t('No bill photo')}</Text>
        </View>
      )}
      {x.note ? <Text size="sm">“{x.note}”</Text> : null}
      {canApprove && !rejecting ? (
        <View style={styles.row}>
          <Button title={t('Reject')} variant="outline" onPress={() => setRejecting(true)} style={{ flex: 1 }} />
          <Button title={t('Approve')} onPress={() => decide.mutate({ status: 'APPROVED' })} loading={decide.isPending} style={{ flex: 1 }} />
        </View>
      ) : null}
      {rejecting ? (
        <View style={{ gap: SPACE.sm }}>
          <Field label={t('Why? The staff member sees this.')} value={why} onChangeText={setWhy} maxLength={300} autoFocus />
          <View style={styles.row}>
            <Button title={t('Back')} variant="ghost" onPress={() => setRejecting(false)} style={{ flex: 1 }} />
            <Button title={t('Reject')} variant="destructive" disabled={!why.trim()} loading={decide.isPending} onPress={() => decide.mutate({ status: 'REJECTED', note: why.trim() })} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

/** A person's approved claims with "Pay ₹…": choose Cash / UPI / Bank and an optional reference. */
function PayCard({ g, base, from, to, canApprove }: { g: { objectId: string; name: string; items: StaffExpenseDto[] }; base: string; from: string; to: string; canApprove: boolean }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<StaffExpensePayMethod>('UPI');
  const [ref, setRef] = useState('');
  const amount = g.items.reduce((n, x) => n + x.amount, 0);
  const pay = useMutation({
    mutationFn: () => api.post<{ done: number; amount: number }>(`${base}/pay`, { objectId: g.objectId, from, to, method, ref: method === 'CASH' ? null : ref.trim() || null }),
    onSuccess: () => (setOpen(false), setRef(''), refresh()),
    onError: (e) => Alert.alert(t('Could not save'), errorMessage(e)),
  });
  return (
    <Card style={{ gap: SPACE.sm }}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text weight="700">{g.name}</Text>
          <Text size="sm" tone="muted">
            {t('{{n}} claims approved', { n: g.items.length })}
          </Text>
        </View>
        <Text weight="700" size="lg">
          {inr(amount)}
        </Text>
      </View>
      {g.items.map((x) => (
        <View key={x.id} style={styles.row}>
          <Text size="sm" style={{ flex: 1 }}>
            {dayLabel(x.day)} · {t(STAFF_EXPENSE_CATEGORY_LABELS[x.category])}
          </Text>
          <Text size="sm">{inr(x.amount)}</Text>
        </View>
      ))}
      {canApprove && !open ? <Button title={t('Pay {{a}}', { a: inr(amount) })} onPress={() => setOpen(true)} /> : null}
      {open ? (
        <View style={{ gap: SPACE.sm }}>
          <Chips options={STAFF_EXPENSE_PAY_METHODS.map((m) => ({ value: m, label: t(STAFF_EXPENSE_PAY_METHOD_LABELS[m]) }))} value={method} onChange={setMethod} />
          {method !== 'CASH' ? <Field label={t('Reference / UTR (optional)')} value={ref} onChangeText={setRef} maxLength={100} /> : null}
          <View style={styles.row}>
            <Button title={t('Back')} variant="ghost" onPress={() => setOpen(false)} style={{ flex: 1 }} />
            <Button title={t('Mark paid')} loading={pay.isPending} onPress={() => pay.mutate()} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

function whoText(x: StaffExpenseDto, t: (k: string, o?: Record<string, unknown>) => string) {
  if (x.status === 'PAID') return [t('Paid'), when(x.paidAt ?? x.decidedAt), x.payMethod ? t(STAFF_EXPENSE_PAY_METHOD_LABELS[x.payMethod]) : null, x.payRef].filter(Boolean).join(' · ');
  if (x.status === 'REJECTED') return [t('Rejected'), x.decisionNote ? `“${x.decisionNote}”` : null, x.decidedBy].filter(Boolean).join(' · ');
  if (x.status === 'APPROVED') return [t('Approved'), when(x.approvedAt ?? x.decidedAt), x.approvedBy ?? x.decidedBy].filter(Boolean).join(' · ');
  return t('Waiting');
}

/** History: one row per person; tap to see each claim with who decided it and how it was paid. */
function PersonHistory({ row, claims }: { row: StaffExpenseSummaryDto['rows'][number]; claims: StaffExpenseDto[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Card onPress={() => setOpen(!open)} style={{ gap: SPACE.sm }}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text weight="700">{row.name ?? '—'}</Text>
          <Text size="sm" tone="muted">
            {[t('{{n}} claims', { n: row.claims }), row.toPay ? t('{{a}} to pay', { a: inr(row.toPay) }) : null, row.pending ? t('{{a}} waiting', { a: inr(row.pending) }) : null, !row.toPay && !row.pending && row.paid ? t('all paid') : null]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        <Text weight="700">{inr(row.claimed)} ›</Text>
      </View>
      {open
        ? [...claims]
            .sort((a, b) => b.day.localeCompare(a.day))
            .map((x) => (
              <View key={x.id} style={styles.histRow}>
                <View style={styles.row}>
                  <Text size="sm" weight="600" style={{ flex: 1 }}>
                    {dayLabel(x.day)} · {t(STAFF_EXPENSE_CATEGORY_LABELS[x.category])}
                  </Text>
                  <Text size="sm" weight="600">
                    {inr(x.amount)}
                  </Text>
                </View>
                <View style={styles.row}>
                  <Pill label={t(STAFF_EXPENSE_STATUS_LABELS[x.status])} color={COLOR[x.status]} />
                  <Text size="sm" tone="muted" style={{ flex: 1 }}>
                    {whoText(x, t)}
                  </Text>
                </View>
              </View>
            ))
        : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { padding: SPACE.lg, gap: SPACE.md, paddingBottom: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, flexWrap: 'wrap' },
  month: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bill: { width: '100%', height: 280, borderRadius: 12 },
  noBill: { height: 70, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sum: { borderRadius: 16, padding: SPACE.lg, gap: 6 },
  sumBig: { color: '#fff', fontSize: 24, fontWeight: '700' },
  sumSmall: { color: '#ffffffd9', fontSize: 13 },
  histRow: { gap: 4, paddingTop: SPACE.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#0002' },
});
