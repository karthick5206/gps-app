import {
  STAFF_EXPENSE_CATEGORY_LABELS,
  STAFF_EXPENSE_FLAG_LABELS,
  STAFF_EXPENSE_PAY_METHOD_LABELS,
  STAFF_EXPENSE_PAY_METHODS,
  STAFF_EXPENSE_STATUS_LABELS,
  type StaffExpenseDto,
  type StaffExpensePayMethod,
  type StaffExpenseStatus,
  type StaffExpenseSummaryRowDto,
} from '@veetracer/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, ReceiptIcon } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { api, errorMessage, fetchBlob } from '@/lib/api';
import { cn } from '@/lib/utils';
import { JOBS_KEY, useJobsMutation } from './api';

type View = 'PENDING' | 'APPROVED' | 'PAID' | 'REJECTED' | 'HISTORY';

/** '/jobs/expenses' (Field jobs) or '/expense-claims' (Expense claims add-on): same endpoints, different menu permission. */
const Base = createContext('/jobs/expenses');
const claimsApi = (base: string) => ({
  decide: (id: string, b: { status: 'APPROVED' | 'REJECTED'; note?: string | null }) => api.put<StaffExpenseDto>(`${base}/${id}/decision`, b),
  bulk: (b: { ids: string[]; status: 'APPROVED' | 'REJECTED'; note?: string | null }) => api.put<{ done: number; skipped: number }>(`${base}/bulk`, b),
  pay: (b: { objectId: string; from: string; to: string; method: StaffExpensePayMethod; ref?: string | null }) => api.post<{ done: number; amount: number }>(`${base}/pay`, b),
});

const rs = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const monthRange = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}` };
};
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const monthLabel = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

/** Field jobs → Expenses: To approve (grouped by person, bulk approve), To pay (pay a person in one go), Paid, Rejected, History. */
export function ExpensesTab({ today, base = '/jobs/expenses', perm = 'jobs' }: { today: string; base?: string; perm?: 'jobs' | 'expense_claims' }) {
  return (
    <Base.Provider value={base}>
      <Claims today={today} base={base} perm={perm} />
    </Base.Provider>
  );
}

function Claims({ today, base, perm }: { today: string; base: string; perm: 'jobs' | 'expense_claims' }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const canDecide = can(perm, 'approve');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [view, setView] = useState<View>('PENDING');
  const [staff, setStaff] = useState('all');
  const { from, to } = monthRange(month);
  const list = useQuery({ queryKey: [JOBS_KEY, 'expenses', base, from, to], queryFn: ({ signal }) => api.get<StaffExpenseDto[]>(base, { from, to }, signal), placeholderData: (prev) => prev });
  const summary = useQuery({
    queryKey: [JOBS_KEY, 'expense-summary', base, from, to],
    queryFn: ({ signal }) => api.get<{ rows: StaffExpenseSummaryRowDto[]; totals: Omit<StaffExpenseSummaryRowDto, 'objectId' | 'name'> }>(`${base}/summary`, { from, to }, signal),
    placeholderData: (prev) => prev,
  });
  const all = useMemo(() => (list.data ?? []).filter((r) => staff === 'all' || r.objectId === staff), [list.data, staff]);
  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of list.data ?? []) m.set(r.objectId, r.name ?? '—');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list.data]);
  const of = (s: StaffExpenseStatus) => all.filter((r) => r.status === s);
  const sum = (rows: StaffExpenseDto[]) => rows.reduce((n, r) => n + r.amount, 0);
  const [pay, setPay] = useState<{ objectId: string; name: string; amount: number; count: number } | null>(null);

  const tabs: { v: View; label: string; extra?: string }[] = [
    { v: 'PENDING', label: t('To approve'), extra: `${of('PENDING').length} · ${rs(sum(of('PENDING')))}` },
    { v: 'APPROVED', label: t('To pay'), extra: `${of('APPROVED').length} · ${rs(sum(of('APPROVED')))}` },
    { v: 'PAID', label: t('Paid'), extra: rs(sum(of('PAID'))) },
    { v: 'REJECTED', label: t('Rejected'), extra: String(of('REJECTED').length) },
    { v: 'HISTORY', label: t('History') },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-md border">
          <Button size="icon" variant="ghost" aria-label={t('Previous month')} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeftIcon />
          </Button>
          <span className="min-w-36 text-center text-sm font-medium">{monthLabel(month)}</span>
          <Button size="icon" variant="ghost" aria-label={t('Next month')} onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= today.slice(0, 7)}>
            <ChevronRightIcon />
          </Button>
        </div>
        <Select value={staff} onValueChange={setStaff}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('All staff')}</SelectItem>
            {people.map(([id, name]) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" className="ml-auto" onClick={() => downloadExcel(list.data ?? [], summary.data?.rows ?? [], month).catch((e) => toast.error(errorMessage(e)))} disabled={!list.data?.length}>
          <DownloadIcon /> {t('Download Excel')}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Tile tone="warning" value={rs(sum(of('PENDING')))} label={t('Waiting · {{n}} claims', { n: of('PENDING').length })} />
        <Tile tone="success" value={rs(sum(of('APPROVED')))} label={t('Approved, not paid · {{n}}', { n: of('APPROVED').length })} />
        <Tile tone="info" value={rs(sum(of('PAID')))} label={t('Paid this month')} />
        <Tile tone="danger" value={rs(sum(of('REJECTED')))} label={t('Rejected · {{n}}', { n: of('REJECTED').length })} />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((x) => (
          <button
            key={x.v}
            type="button"
            onClick={() => setView(x.v)}
            className={cn('rounded-full border px-3 py-1.5 text-sm font-medium', view === x.v ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}
          >
            {x.label}
            {x.extra && <span className="ml-1.5 opacity-75">{x.extra}</span>}
          </button>
        ))}
      </div>

      {list.isLoading ? (
        <Skeleton className="h-40" />
      ) : view === 'PENDING' ? (
        <ApproveView rows={of('PENDING')} canDecide={canDecide} />
      ) : view === 'APPROVED' ? (
        <ToPayView rows={of('APPROVED')} canDecide={canDecide} onPay={setPay} />
      ) : view === 'HISTORY' ? (
        <HistoryView summary={summary.data?.rows ?? []} rows={list.data ?? []} staff={staff} canDecide={canDecide} onPay={setPay} />
      ) : (
        <ClaimsTable rows={of(view)} empty={view === 'PAID' ? t('Nothing paid this month yet.') : t('No rejected claims this month.')} />
      )}
      <PayDialog pay={pay} from={from} to={to} onClose={() => setPay(null)} />
    </div>
  );
}

function Tile({ tone, value, label }: { tone: 'warning' | 'success' | 'info' | 'danger'; value: string; label: string }) {
  const bg = { warning: 'bg-warning-soft', success: 'bg-success-soft', info: 'bg-muted', danger: 'bg-destructive/10' }[tone];
  return (
    <Card className={cn('border-0 p-3', bg)}>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </Card>
  );
}

function groupBy(rows: StaffExpenseDto[]) {
  const m = new Map<string, StaffExpenseDto[]>();
  for (const r of rows) m.set(r.objectId, [...(m.get(r.objectId) ?? []), r]);
  return [...m.entries()].map(([objectId, items]) => ({ objectId, name: items[0].name ?? '—', items: items.sort((a, b) => b.day.localeCompare(a.day)) }));
}

/** Small bill picture, loaded with the admin's login. Click to open full size. */
function BillThumb({ x }: { x: StaffExpenseDto }) {
  const { t } = useTranslation();
  const base = useContext(Base);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!x.hasPhoto) return;
    let u: string | null = null;
    let live = true;
    fetchBlob(`${base}/${x.id}/photo`)
      .then((b) => {
        u = URL.createObjectURL(b);
        if (live) setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [x.id, x.hasPhoto, base]);
  if (!x.hasPhoto) return <div className="grid size-12 shrink-0 place-items-center rounded-md bg-destructive/10 text-center text-[10px] font-semibold leading-tight text-destructive">{t('No bill')}</div>;
  return (
    <button type="button" aria-label={t('See bill')} onClick={() => url && window.open(url, '_blank', 'noopener')} className="size-12 shrink-0 overflow-hidden rounded-md bg-muted">
      {url && <img src={url} alt="" className="size-full object-cover" />}
    </button>
  );
}

function What({ x }: { x: StaffExpenseDto }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 flex-1">
      <div className="font-medium">
        {t(STAFF_EXPENSE_CATEGORY_LABELS[x.category])} · {rs(x.amount)}
        {(x.flags ?? []).map((f) => (
          <Badge key={f} variant={f === 'NO_BILL' ? 'destructive' : 'warning'} className="ml-1.5 align-middle">
            {t(STAFF_EXPENSE_FLAG_LABELS[f])}
          </Badge>
        ))}
      </div>
      <div className="truncate text-xs text-muted-foreground">
        {shortDay(x.day)}
        {x.jobNumber ? ` · ${t('Job {{n}}', { n: x.jobNumber })}` : ''}
        {x.note ? ` · “${x.note}”` : ''}
      </div>
    </div>
  );
}

function ApproveView({ rows, canDecide }: { rows: StaffExpenseDto[]; canDecide: boolean }) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [reject, setReject] = useState<string[] | null>(null);
  const [reason, setReason] = useState('');
  const groups = groupBy(rows);
  const c = claimsApi(useContext(Base));
  const one = useJobsMutation((v: { id: string; status: 'APPROVED' | 'REJECTED'; note?: string }) => c.decide(v.id, { status: v.status, note: v.note }));
  const bulk = useJobsMutation((v: { ids: string[]; status: 'APPROVED' | 'REJECTED'; note?: string }) => c.bulk(v));
  const busy = one.isPending || bulk.isPending;
  useEffect(() => setTicked((s) => new Set([...s].filter((id) => rows.some((r) => r.id === id)))), [rows]);
  const toggle = (ids: string[], on: boolean) =>
    setTicked((s) => {
      const n = new Set(s);
      for (const id of ids) on ? n.add(id) : n.delete(id);
      return n;
    });
  const done = () => (setReject(null), setReason(''), setTicked(new Set()));
  const run = (ids: string[], status: 'APPROVED' | 'REJECTED', note?: string) => {
    const onError = (e: unknown) => toast.error(errorMessage(e));
    if (ids.length === 1) one.mutate({ id: ids[0], status, note }, { onSuccess: done, onError });
    else bulk.mutate({ ids, status, note }, { onSuccess: (r) => (done(), toast.success(status === 'APPROVED' ? t('{{n}} claims approved', { n: r.done }) : t('{{n}} claims rejected', { n: r.done }))), onError });
  };
  const tickedRows = rows.filter((r) => ticked.has(r.id));
  if (!rows.length) return <EmptyState icon={ReceiptIcon} title={t('Nothing waiting for approval')} description={t('Staff send claims with a bill photo from the Tracker app (Jobs → My expenses).')} />;
  return (
    <div className="space-y-3">
      {groups.map((g) => {
        const ids = g.items.map((x) => x.id);
        const all = ids.every((id) => ticked.has(id));
        return (
          <Card key={g.objectId} className="overflow-hidden p-0">
            <div className="flex items-center gap-3 bg-muted/50 px-3 py-2 font-semibold">
              {canDecide && <Checkbox checked={all} onCheckedChange={(v) => toggle(ids, !!v)} aria-label={t('Tick all of {{n}}', { n: g.name })} />}
              <span className="flex-1">
                {g.name} <span className="text-sm font-normal text-muted-foreground">· {t('{{n}} claims', { n: g.items.length })}</span>
              </span>
              <span className="tabular-nums">{rs(g.items.reduce((n, x) => n + x.amount, 0))}</span>
            </div>
            {g.items.map((x) => (
              <div key={x.id} className="flex items-center gap-3 border-t px-3 py-2">
                {canDecide && <Checkbox checked={ticked.has(x.id)} onCheckedChange={(v) => toggle([x.id], !!v)} aria-label={t('Tick')} />}
                <BillThumb x={x} />
                <What x={x} />
                {canDecide && (
                  <div className="flex shrink-0 gap-1.5">
                    <Button size="sm" onClick={() => run([x.id], 'APPROVED')} disabled={busy}>
                      {t('Approve')}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setReject([x.id])} disabled={busy}>
                      {t('Reject')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </Card>
        );
      })}
      {canDecide && tickedRows.length > 0 && (
        <div className="sticky bottom-3 flex items-center justify-between gap-3 rounded-lg bg-primary px-4 py-2.5 text-primary-foreground shadow-lg">
          <span>{t('{{n}} ticked · {{a}}', { n: tickedRows.length, a: rs(tickedRows.reduce((n, x) => n + x.amount, 0)) })}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setReject(tickedRows.map((x) => x.id))} disabled={busy}>
              {t('Reject ticked…')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => run(tickedRows.map((x) => x.id), 'APPROVED')} disabled={busy}>
              {t('Approve ticked')}
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={!!reject}
        onOpenChange={(o) => !o && (setReject(null), setReason(''))}
        title={reject && reject.length > 1 ? t('Reject {{n}} claims?', { n: reject.length }) : t('Reject this claim?')}
        description={
          <div className="space-y-2">
            <p>{t('Tell the staff member why. They see it in the Tracker app.')}</p>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={t('Reason')} autoFocus />
          </div>
        }
        confirmLabel={t('Reject')}
        destructive
        pending={busy}
        onConfirm={() => reject && reason.trim() && run(reject, 'REJECTED', reason.trim())}
      />
    </div>
  );
}

function ToPayView({ rows, canDecide, onPay }: { rows: StaffExpenseDto[]; canDecide: boolean; onPay: (p: { objectId: string; name: string; amount: number; count: number }) => void }) {
  const { t } = useTranslation();
  if (!rows.length) return <EmptyState icon={ReceiptIcon} title={t('Nothing approved waiting to be paid')} description={t('Approved claims show here until you mark them paid.')} />;
  return (
    <div className="space-y-3">
      {groupBy(rows).map((g) => {
        const amount = g.items.reduce((n, x) => n + x.amount, 0);
        return (
          <Card key={g.objectId} className="overflow-hidden p-0">
            <div className="flex items-center gap-3 bg-muted/50 px-3 py-2 font-semibold">
              <span className="flex-1">
                {g.name} <span className="text-sm font-normal text-muted-foreground">· {t('{{n}} claims', { n: g.items.length })}</span>
              </span>
              {canDecide ? (
                <Button size="sm" onClick={() => onPay({ objectId: g.objectId, name: g.name, amount, count: g.items.length })}>
                  {t('Pay {{a}}…', { a: rs(amount) })}
                </Button>
              ) : (
                <span className="tabular-nums">{rs(amount)}</span>
              )}
            </div>
            {g.items.map((x) => (
              <div key={x.id} className="flex items-center gap-3 border-t px-3 py-2">
                <BillThumb x={x} />
                <What x={x} />
                <span className="shrink-0 text-xs text-muted-foreground">{x.approvedBy ? t('Approved by {{n}} · {{d}}', { n: x.approvedBy, d: when(x.approvedAt) }) : ''}</span>
              </div>
            ))}
          </Card>
        );
      })}
    </div>
  );
}

function statusBadge(s: StaffExpenseStatus) {
  return s === 'PENDING' ? 'warning' : s === 'REJECTED' ? 'destructive' : s === 'PAID' ? 'muted' : 'success';
}

function whoText(x: StaffExpenseDto, t: (k: string, o?: Record<string, unknown>) => string) {
  if (x.status === 'PAID') return [x.payMethod ? t(STAFF_EXPENSE_PAY_METHOD_LABELS[x.payMethod]) : t('Paid'), x.payRef, x.paidBy, when(x.paidAt ?? x.decidedAt)].filter(Boolean).join(' · ');
  if (x.status === 'REJECTED') return [x.decisionNote ? `“${x.decisionNote}”` : '', x.decidedBy, when(x.decidedAt)].filter(Boolean).join(' · ');
  if (x.status === 'APPROVED') return [x.approvedBy ?? x.decidedBy, when(x.approvedAt ?? x.decidedAt)].filter(Boolean).join(' · ');
  return '—';
}

function ClaimsTable({ rows, empty, showStaff = true }: { rows: StaffExpenseDto[]; empty: string; showStaff?: boolean }) {
  const { t } = useTranslation();
  if (!rows.length) return <EmptyState icon={ReceiptIcon} title={empty} />;
  return (
    <Card className="p-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Date')}</TableHead>
            {showStaff && <TableHead>{t('Staff')}</TableHead>}
            <TableHead>{t('For')}</TableHead>
            <TableHead>{t('Job')}</TableHead>
            <TableHead className="text-right">{t('Amount')}</TableHead>
            <TableHead>{t('Bill')}</TableHead>
            <TableHead>{t('Status')}</TableHead>
            <TableHead>{t('Who / when')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...rows]
            .sort((a, b) => b.day.localeCompare(a.day))
            .map((x) => (
              <TableRow key={x.id}>
                <TableCell className="whitespace-nowrap">{shortDay(x.day)}</TableCell>
                {showStaff && <TableCell>{x.name ?? '—'}</TableCell>}
                <TableCell>
                  {t(STAFF_EXPENSE_CATEGORY_LABELS[x.category])}
                  {x.note && <div className="max-w-56 truncate text-xs text-muted-foreground">{x.note}</div>}
                </TableCell>
                <TableCell>{x.jobNumber ?? '—'}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{rs(x.amount)}</TableCell>
                <TableCell>
                  <BillThumb x={x} />
                </TableCell>
                <TableCell>
                  <Badge variant={statusBadge(x.status)}>{t(STAFF_EXPENSE_STATUS_LABELS[x.status])}</Badge>
                </TableCell>
                <TableCell className="max-w-64 text-sm text-muted-foreground">{whoText(x, t)}</TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </Card>
  );
}

function HistoryView({
  summary,
  rows,
  staff,
  canDecide,
  onPay,
}: {
  summary: StaffExpenseSummaryRowDto[];
  rows: StaffExpenseDto[];
  staff: string;
  canDecide: boolean;
  onPay: (p: { objectId: string; name: string; amount: number; count: number }) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(staff === 'all' ? null : staff);
  useEffect(() => setOpen(staff === 'all' ? null : staff), [staff]);
  const list = summary.filter((s) => staff === 'all' || s.objectId === staff);
  if (!list.length) return <EmptyState icon={ReceiptIcon} title={t('No expense claims this month')} />;
  const total = list.reduce((a, s) => ({ claims: a.claims + s.claims, claimed: a.claimed + s.claimed, paid: a.paid + s.paid, toPay: a.toPay + s.toPay, pending: a.pending + s.pending }), { claims: 0, claimed: 0, paid: 0, toPay: 0, pending: 0 });
  const person = open ? rows.filter((r) => r.objectId === open) : [];
  return (
    <div className="space-y-3">
      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Staff')}</TableHead>
              <TableHead className="text-right">{t('Claims')}</TableHead>
              <TableHead className="text-right">{t('Claimed')}</TableHead>
              <TableHead className="text-right">{t('Waiting')}</TableHead>
              <TableHead className="text-right">{t('Paid')}</TableHead>
              <TableHead className="text-right">{t('To pay')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((s) => (
              <TableRow key={s.objectId} className={cn('cursor-pointer', open === s.objectId && 'bg-muted/60')} onClick={() => setOpen(open === s.objectId ? null : s.objectId)}>
                <TableCell className="font-medium">{s.name ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{s.claims}</TableCell>
                <TableCell className="text-right tabular-nums">{rs(s.claimed)}</TableCell>
                <TableCell className="text-right tabular-nums">{s.pending ? rs(s.pending) : '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{rs(s.paid)}</TableCell>
                <TableCell className={cn('text-right font-semibold tabular-nums', s.toPay > 0 && 'text-success-fg')}>{rs(s.toPay)}</TableCell>
                <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                  {s.toPay > 0 && canDecide ? (
                    <Button size="sm" onClick={() => onPay({ objectId: s.objectId, name: s.name ?? '—', amount: s.toPay, count: rows.filter((r) => r.objectId === s.objectId && r.status === 'APPROVED').length })}>
                      {t('Pay {{a}}…', { a: rs(s.toPay) })}
                    </Button>
                  ) : s.toPay === 0 && s.pending === 0 && s.paid > 0 ? (
                    <Badge variant="muted">{t('All paid')}</Badge>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
            {list.length > 1 && (
              <TableRow className="font-semibold">
                <TableCell>{t('Total')}</TableCell>
                <TableCell className="text-right tabular-nums">{total.claims}</TableCell>
                <TableCell className="text-right tabular-nums">{rs(total.claimed)}</TableCell>
                <TableCell className="text-right tabular-nums">{rs(total.pending)}</TableCell>
                <TableCell className="text-right tabular-nums">{rs(total.paid)}</TableCell>
                <TableCell className="text-right tabular-nums">{rs(total.toPay)}</TableCell>
                <TableCell />
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
      {open ? (
        <div className="space-y-2">
          <div className="font-semibold">{t('{{n}} · every claim this month', { n: person[0]?.name ?? '—' })}</div>
          <ClaimsTable rows={person} empty={t('No claims')} showStaff={false} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('Click a name to see each claim: who approved or rejected it, and how it was paid.')}</p>
      )}
    </div>
  );
}

function PayDialog({ pay, from, to, onClose }: { pay: { objectId: string; name: string; amount: number; count: number } | null; from: string; to: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [method, setMethod] = useState<StaffExpensePayMethod>('UPI');
  const [ref, setRef] = useState('');
  const c = claimsApi(useContext(Base));
  const m = useJobsMutation((v: { objectId: string; method: StaffExpensePayMethod; ref: string }) => c.pay({ objectId: v.objectId, from, to, method: v.method, ref: v.ref || null }));
  useEffect(() => setRef(''), [pay?.objectId]);
  return (
    <Dialog open={!!pay} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pay ? t('Pay {{n}} {{a}}', { n: pay.name, a: rs(pay.amount) }) : ''}</DialogTitle>
          <DialogDescription>{pay ? t('Marks all {{c}} approved claims of this month as paid. The staff member sees it in the Tracker app.', { c: pay.count }) : ''}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex gap-2">
            {STAFF_EXPENSE_PAY_METHODS.map((x) => (
              <Button key={x} type="button" variant={method === x ? 'default' : 'outline'} onClick={() => setMethod(x)}>
                {t(STAFF_EXPENSE_PAY_METHOD_LABELS[x])}
              </Button>
            ))}
          </div>
          {method !== 'CASH' && <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={100} placeholder={t('Reference / UTR (optional)')} />}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={!pay || m.isPending}
            onClick={() =>
              pay &&
              m.mutate(
                { objectId: pay.objectId, method, ref: method === 'CASH' ? '' : ref.trim() },
                { onSuccess: (r) => (toast.success(t('{{n}} claims marked paid · {{a}}', { n: r.done, a: rs(r.amount) })), onClose()), onError: (e) => toast.error(errorMessage(e)) },
              )
            }
          >
            {t('Mark paid')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Two sheets: one row per person, and every claim (for the accountant). */
async function downloadExcel(rows: StaffExpenseDto[], summary: StaffExpenseSummaryRowDto[], month: string) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const s1 = XLSX.utils.json_to_sheet(summary.map((s) => ({ Staff: s.name ?? '', Claims: s.claims, Claimed: s.claimed, Waiting: s.pending, Paid: s.paid, 'To pay': s.toPay, Rejected: s.rejected })));
  s1['!cols'] = [24, 8, 12, 12, 12, 12, 12].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, s1, 'By staff');
  const s2 = XLSX.utils.json_to_sheet(
    [...rows]
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.day.localeCompare(b.day))
      .map((x) => ({
        Date: x.day,
        Staff: x.name ?? '',
        For: STAFF_EXPENSE_CATEGORY_LABELS[x.category],
        Job: x.jobNumber ?? '',
        Amount: x.amount,
        Note: x.note ?? '',
        Bill: x.hasPhoto ? 'Yes' : 'No',
        Status: STAFF_EXPENSE_STATUS_LABELS[x.status],
        'Approved by': x.approvedBy ?? '',
        'Paid by': x.paidBy ?? '',
        'Paid on': x.paidAt ? x.paidAt.slice(0, 10) : '',
        'Paid with': x.payMethod ? STAFF_EXPENSE_PAY_METHOD_LABELS[x.payMethod] : '',
        Reference: x.payRef ?? '',
        'Reject reason': x.status === 'REJECTED' ? (x.decisionNote ?? '') : '',
      })),
  );
  s2['!cols'] = [11, 22, 18, 8, 10, 30, 6, 10, 18, 18, 11, 12, 16, 24].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, s2, 'All claims');
  XLSX.writeFile(wb, `Expense-claims-${month}.xlsx`);
}
