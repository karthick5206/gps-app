import { useQuery } from '@tanstack/react-query';
import type { CashDayDto, RoutesTodayDto } from '@veetracer/shared';
import { CheckCircle2Icon, MapPinIcon, RouteIcon, Undo2Icon, WalletIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/features/auth/auth-context';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { JOBS_KEY, useJobsMutation } from './api';
import { hhmm, JobStatusBadge } from './JobDialogs';

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? 'now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** "Routes today": each person's stops in visiting order with progress, so the office sees who is where at a glance. */
export function RoutesTab({ today, onOpen }: { today: string; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const [day, setDay] = useState(today);
  const q = useQuery({ queryKey: [JOBS_KEY, 'routes', day], queryFn: ({ signal }) => api.get<RoutesTodayDto>('/jobs/routes', { day }, signal), refetchInterval: 60_000 });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-44" />
        {day !== today && (
          <Button variant="outline" size="sm" onClick={() => setDay(today)}>
            {t('Today')}
          </Button>
        )}
        <span className="text-sm text-muted-foreground">{t('Stops in visiting order. Set the order with Jobs → tick jobs → Assign → Plan a route.')}</span>
      </div>
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : !q.data?.staff.length ? (
        <EmptyState icon={RouteIcon} title={t('No assigned jobs on this day')} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {q.data.staff.map((s) => {
            const total = s.jobs.length;
            const pct = total ? Math.round(((s.done + s.notDone) / total) * 100) : 0;
            return (
              <Card key={s.objectId} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{s.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {t('{{done}} of {{total}} done', { done: s.done, total })}
                      {s.notDone ? ` · ${t('{{n}} not done', { n: s.notDone })}` : ''} · {t('about {{km}} km', { km: s.km })}
                      {s.at ? ` · ${t('phone seen {{ago}}', { ago: ago(s.at.at) })}` : ''}
                    </div>
                  </div>
                  {s.late > 0 ? <Badge variant="destructive">{t('{{n}} late', { n: s.late })}</Badge> : <Badge variant="success">{t('On time')}</Badge>}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                </div>
                <ol className="space-y-1.5">
                  {s.jobs.map((j, i) => (
                    <li key={j.id}>
                      <button type="button" onClick={() => onOpen(j.id)} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-muted">
                        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold', j.status === 'COMPLETED' ? 'bg-emerald-600 text-white' : j.status === 'FAILED' ? 'bg-red-600 text-white' : 'bg-muted')}>
                          {j.routeSeq ?? i + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {j.customerName ?? j.title}
                          {j.windowFrom !== null && <span className="text-muted-foreground"> · {hhmm(j.windowFrom)}</span>}
                          {j.lat === null && <MapPinIcon className="ml-1 inline size-3 text-muted-foreground" aria-label={t('No map pin')} />}
                        </span>
                        <JobStatusBadge status={j.status} />
                      </button>
                    </li>
                  ))}
                </ol>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** "Cash handover": what each person collected on a day; cash is marked received when handed in, short / extra shows in colour. */
export function CashTab({ today }: { today: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [day, setDay] = useState(today);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const q = useQuery({ queryKey: [JOBS_KEY, 'cash', day], queryFn: ({ signal }) => api.get<CashDayDto>('/jobs/cash', { day }, signal) });
  const receive = useJobsMutation((b: { objectId: string; day: string; amount: number }) => api.post<CashDayDto>('/jobs/cash/receive', b));
  const undo = useJobsMutation((b: { objectId: string; day: string }) => api.post<CashDayDto>('/jobs/cash/undo', b));
  const rows = q.data?.staff ?? [];
  const sum = (k: 'cash' | 'upi' | 'other') => rows.reduce((n, r) => n + r[k], 0);
  const pending = rows.filter((r) => r.cash > 0 && !r.received).reduce((n, r) => n + r.cash, 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-44" />
        {day !== today && (
          <Button variant="outline" size="sm" onClick={() => setDay(today)}>
            {t('Today')}
          </Button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          [t('Cash collected'), sum('cash')],
          [t('UPI (to bank)'), sum('upi')],
          [t('Cheque / card / other'), sum('other')],
          [t('Cash not yet handed in'), pending],
        ].map(([label, n], i) => (
          <Card key={String(label)} className={cn('p-3', i === 3 && pending > 0 && 'border-amber-500')}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-xl font-bold">{inr(Number(n))}</div>
          </Card>
        ))}
      </div>
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : !rows.length ? (
        <EmptyState icon={WalletIcon} title={t('No money collected on this day')} />
      ) : (
        <Card className="divide-y">
          {rows.map((r) => {
            const diff = r.received ? r.received.amount - r.cash : 0;
            return (
              <div key={r.objectId} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-40 flex-1">
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {t('{{n}} jobs', { n: r.jobs })} · {t('Cash')} {inr(r.cash)} · UPI {inr(r.upi)}
                    {r.other ? ` · ${t('Other')} ${inr(r.other)}` : ''}
                  </div>
                </div>
                {r.received ? (
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle2Icon className="size-4 text-emerald-600" />
                    <span>
                      {t('Received {{amount}}', { amount: inr(r.received.amount) })}
                      {r.received.byName ? ` · ${r.received.byName}` : ''}
                    </span>
                    {diff !== 0 && <Badge variant={diff < 0 ? 'destructive' : 'warning'}>{diff < 0 ? t('{{amount}} short', { amount: inr(-diff) }) : t('{{amount}} extra', { amount: inr(diff) })}</Badge>}
                    {can('jobs', 'approve') && (
                      <Button variant="ghost" size="sm" disabled={undo.isPending} onClick={() => undo.mutate({ objectId: r.objectId, day }, { onError: (e) => toast.error(errorMessage(e)) })}>
                        <Undo2Icon /> {t('Undo')}
                      </Button>
                    )}
                  </div>
                ) : r.cash > 0 && can('jobs', 'approve') ? (
                  <div className="flex items-center gap-2">
                    <Input className="w-28" inputMode="decimal" value={amounts[r.objectId] ?? String(r.cash)} onChange={(e) => setAmounts({ ...amounts, [r.objectId]: e.target.value })} aria-label={t('Amount received')} />
                    <Button
                      size="sm"
                      disabled={receive.isPending}
                      onClick={() => {
                        const amount = Number(amounts[r.objectId] ?? r.cash);
                        if (!(amount >= 0)) return toast.error(t('Enter the amount received'));
                        receive.mutate({ objectId: r.objectId, day, amount }, { onSuccess: () => toast.success(t('Marked received')), onError: (e) => toast.error(errorMessage(e)) });
                      }}
                    >
                      {receive.isPending && <Spinner />}
                      {t('Mark received')}
                    </Button>
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">{r.cash > 0 ? t('Cash to hand in') : t('No cash')}</span>
                )}
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
