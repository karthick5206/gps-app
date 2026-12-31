import { DEFAULT_FAIL_REASONS, JOB_PLAN_EVERY_LABELS, JOB_PRIORITY_LABELS, type JobPlanDto, JOB_STATUS_LABELS, JOB_STATUSES, type JobCustomerDto, type JobDto, type JobSettingsDto, type JobStatus, type JobTypeDto } from '@veetracer/shared';
import maplibregl from 'maplibre-gl';
import { BriefcaseIcon, LocateFixedIcon, MaximizeIcon, MinimizeIcon, RepeatIcon, ChevronLeftIcon, ChevronRightIcon, ColumnsIcon, ListIcon, PencilIcon, PlusIcon, StarIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/features/auth/auth-context';
import { useBasemap } from '@/features/geofences/map/use-basemap';
import { getReportTimeZone, todayInZone } from '@/features/reports/report-time';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { jobsApi, useJobPlans, useJobCustomers, useJobs, useJobSettings, useJobsMutation, useJobStaff, useJobSummary, useJobTypes } from './api';
import { AssignDialog, NeedsActionTab, useNeedsAction } from './AssignTools';
import { CashTab, RoutesTab } from './RoutesCash';
import { ExpensesTab } from './ExpensesTab';
import { CustomerDialog, JobDetailSheet, JobFormDialog, JobStatusBadge, JobTypeDialog, windowText } from './JobDialogs';

type Tab = 'jobs' | 'needs' | 'routes' | 'cash' | 'map' | 'customers' | 'types' | 'recurring' | 'expenses' | 'summary' | 'settings';
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Jobs that can still be (re)assigned in one go. */
const OPEN_FOR_ASSIGN: JobStatus[] = ['UNASSIGNED', 'ASSIGNED', 'ACCEPTED'];
const BOARD: { key: string; label: string; statuses: JobStatus[] }[] = [
  { key: 'new', label: 'To assign / approve', statuses: ['PENDING_APPROVAL', 'UNASSIGNED'] },
  { key: 'assigned', label: 'Assigned', statuses: ['ASSIGNED', 'ACCEPTED'] },
  { key: 'moving', label: 'On the way / on site', statuses: ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'] },
  { key: 'done', label: 'Done', statuses: ['COMPLETED'] },
  { key: 'closed', label: 'Not done', statuses: ['FAILED', 'CANCELLED', 'REJECTED'] },
];

export function JobsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const today = todayInZone(getReportTimeZone());
  const [tab, setTab] = useState<Tab>('jobs');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [openJob, setOpenJob] = useState<string | null>(null);
  const [editJob, setEditJob] = useState<JobDto | null | undefined>(undefined);
  const [assign, setAssign] = useState<JobDto[]>([]);
  const settings = useJobSettings();
  const needs = useNeedsAction();
  const needCount = (needs.data?.failed.length ?? 0) + (needs.data?.unassigned.length ?? 0) + (needs.data?.late.length ?? 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Field jobs')}
        description={t('Give staff jobs, follow them live, and see proof of the work done.')}
        actions={
          can('jobs', 'create') && (
            <Button onClick={() => setEditJob(null)}>
              <PlusIcon /> {t('New job')}
            </Button>
          )
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList>
          <TabsTrigger value="jobs">{t('Jobs')}</TabsTrigger>
          <TabsTrigger value="needs">
            {t('Needs action')}
            {needCount > 0 && (
              <Badge variant="destructive" className="ml-1.5">
                {needCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="routes">{t('Routes today')}</TabsTrigger>
          {settings.data?.cashHandover && <TabsTrigger value="cash">{t('Cash handover')}</TabsTrigger>}
          <TabsTrigger value="map">{t('Map')}</TabsTrigger>
          <TabsTrigger value="customers">{t('Customers')}</TabsTrigger>
          <TabsTrigger value="types">{t('Job types')}</TabsTrigger>
          <TabsTrigger value="recurring">{t('Recurring')}</TabsTrigger>
          <TabsTrigger value="expenses">{t('Expenses')}</TabsTrigger>
          <TabsTrigger value="summary">{t('Summary')}</TabsTrigger>
          {can('jobs', 'edit') && <TabsTrigger value="settings">{t('Settings')}</TabsTrigger>}
        </TabsList>
      </Tabs>
      {(tab === 'jobs' || tab === 'map' || tab === 'summary') && <RangeBar from={from} to={to} today={today} onChange={(f, tt) => (setFrom(f), setTo(tt))} />}
      {tab === 'jobs' && <JobsTab from={from} to={to} onOpen={setOpenJob} assignMany={!!settings.data?.assignMany && can('jobs', 'edit')} onAssign={setAssign} />}
      {tab === 'needs' && <NeedsActionTab today={today} onOpen={setOpenJob} onAssign={(j) => setAssign([j])} />}
      {tab === 'routes' && <RoutesTab today={today} onOpen={setOpenJob} />}
      {tab === 'cash' && <CashTab today={today} />}
      {tab === 'map' && <JobsMap from={from} to={to} onOpen={setOpenJob} />}
      {tab === 'customers' && <CustomersTab />}
      {tab === 'types' && <TypesTab />}
      {tab === 'recurring' && <RecurringTab />}
      {tab === 'expenses' && <ExpensesTab today={today} />}
      {tab === 'summary' && <SummaryTab from={from} to={to} />}
      {tab === 'settings' && <SettingsTab />}
      <AssignDialog jobs={assign} allowDay={assign.length > 1} onClose={() => setAssign([])} />
      <JobDetailSheet jobId={openJob} onOpenChange={(o) => !o && setOpenJob(null)} onEdit={(j) => setEditJob(j)} />
      <JobFormDialog open={editJob !== undefined} onOpenChange={(o) => !o && setEditJob(undefined)} job={editJob ?? null} defaultDay={from} onSaved={(j) => setOpenJob(j.id)} />
    </div>
  );
}

/** Monday of the week of `day`. */
const weekStart = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const fmtDay = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' });

/**
 * Date picker for the jobs pages: quick choices (Today, Tomorrow, This week, Next week, Last 7 days, Custom) and a
 * week strip with the number of jobs on each day, so picking a day is one click instead of stepping day by day.
 */
function RangeBar({ from, to, today, onChange }: { from: string; to: string; today: string; onChange: (from: string, to: string) => void }) {
  const { t } = useTranslation();
  const [custom, setCustom] = useState(false);
  const single = from === to;
  const mon = weekStart(from);
  const sun = addDays(mon, 6);
  const week = useJobs({ from: mon, to: sun });
  const per = new Map<string, number>();
  for (const j of week.data?.jobs ?? []) per.set(j.day, (per.get(j.day) ?? 0) + 1);
  const thisMon = weekStart(today);
  const presets: { key: string; label: string; from: string; to: string }[] = [
    { key: 'today', label: t('Today'), from: today, to: today },
    { key: 'tomorrow', label: t('Tomorrow'), from: addDays(today, 1), to: addDays(today, 1) },
    { key: 'week', label: t('This week'), from: thisMon, to: addDays(thisMon, 6) },
    { key: 'next', label: t('Next week'), from: addDays(thisMon, 7), to: addDays(thisMon, 13) },
    { key: 'last7', label: t('Last 7 days'), from: addDays(today, -6), to: today },
  ];
  const active = custom ? 'custom' : presets.find((p) => p.from === from && p.to === to)?.key ?? (single ? '' : 'custom');
  const pick = (f: string, tt: string) => {
    setCustom(false);
    onChange(f, tt);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {presets.map((p) => (
          <Button key={p.key} size="sm" variant={active === p.key ? 'default' : 'outline'} onClick={() => pick(p.from, p.to)}>
            {p.label}
          </Button>
        ))}
        <Button size="sm" variant={active === 'custom' ? 'default' : 'outline'} onClick={() => setCustom(true)}>
          {t('Custom dates')}
        </Button>
        {active === 'custom' && (
          <span className="flex flex-wrap items-center gap-2">
            <Input type="date" value={from} onChange={(e) => e.target.value && onChange(e.target.value, e.target.value > to ? e.target.value : to)} className="h-8 w-40" aria-label={t('From')} />
            <span className="text-sm text-muted-foreground">{t('to')}</span>
            <Input type="date" value={to} onChange={(e) => e.target.value && onChange(e.target.value < from ? e.target.value : from, e.target.value)} className="h-8 w-40" aria-label={t('To')} />
          </span>
        )}
      </div>
      <div className="flex items-stretch gap-1">
        <Button size="icon" variant="ghost" className="h-auto" aria-label={t('Previous week')} onClick={() => pick(addDays(mon, -7), addDays(mon, -1))}>
          <ChevronLeftIcon />
        </Button>
        <div className="grid flex-1 grid-cols-7 gap-1">
          {Array.from({ length: 7 }, (_, i) => addDays(mon, i)).map((d) => {
            const inRange = d >= from && d <= to;
            const n = per.get(d) ?? 0;
            return (
              <button
                key={d}
                type="button"
                onClick={() => pick(d, d)}
                aria-pressed={single && d === from}
                className={cn(
                  'flex flex-col items-center rounded-md border px-1 py-1.5 text-xs transition-colors',
                  single && d === from ? 'border-primary bg-primary text-primary-foreground' : inRange ? 'border-primary/40 bg-primary/10' : 'hover:bg-muted',
                  d === today && !(single && d === from) && 'border-primary',
                )}
              >
                <span className="opacity-75">{fmtDay(d, { weekday: 'short' })}</span>
                <span className="text-sm font-semibold">{fmtDay(d, { day: 'numeric', month: 'short' })}</span>
                <span className={cn('font-medium', !n && 'opacity-50')}>{n ? t('{{n}} jobs', { n }) : t('No jobs')}</span>
              </button>
            );
          })}
        </div>
        <Button size="icon" variant="ghost" className="h-auto" aria-label={t('Next week')} onClick={() => pick(addDays(mon, 7), addDays(mon, 13))}>
          <ChevronRightIcon />
        </Button>
      </div>
    </div>
  );
}

function JobsTab({ from, to, onOpen, assignMany, onAssign }: { from: string; to: string; onOpen: (id: string) => void; assignMany: boolean; onAssign: (jobs: JobDto[]) => void }) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [view, setView] = useState<'list' | 'board'>('board');
  const [status, setStatus] = useState<string>('');
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [typeId, setTypeId] = useState<string>('');
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const staff = useJobStaff();
  const types = useJobTypes();
  const jobs = useJobs({ from, to, status: view === 'list' ? status || undefined : undefined, assigneeId: assigneeId || undefined, typeId: typeId || undefined, q: dq || undefined });
  const list = jobs.data?.jobs ?? [];
  const counts = jobs.data?.counts ?? {};
  const multiDay = from !== to;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search job no., title, customer, address')} className="w-72" />
        <Select value={assigneeId || 'all'} onValueChange={(v) => setAssigneeId(v === 'all' ? '' : v)}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('All staff')}</SelectItem>
            <SelectItem value="none">{t('Not assigned')}</SelectItem>
            {(staff.data ?? []).map((s) => (
              <SelectItem key={s.objectId} value={s.objectId}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={typeId || 'all'} onValueChange={(v) => setTypeId(v === 'all' ? '' : v)}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('All job types')}</SelectItem>
            {(types.data ?? []).map((x) => (
              <SelectItem key={x.id} value={x.id}>
                {x.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant={view === 'board' ? 'secondary' : 'ghost'} onClick={() => setView('board')}>
            <ColumnsIcon /> {t('Board')}
          </Button>
          <Button size="sm" variant={view === 'list' ? 'secondary' : 'ghost'} onClick={() => setView('list')}>
            <ListIcon /> {t('List')}
          </Button>
        </div>
      </div>

      {assignMany && view === 'list' && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span>{ticked.size ? t('{{n}} ticked', { n: ticked.size }) : t('Tick jobs to assign many at once')}</span>
          <Button size="sm" disabled={!ticked.size} onClick={() => onAssign(list.filter((j) => ticked.has(j.id)))}>
            {t('Assign ticked')}
          </Button>
          {ticked.size > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setTicked(new Set())}>
              {t('Clear')}
            </Button>
          )}
        </div>
      )}
      {view === 'list' && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant={!status ? 'secondary' : 'outline'} onClick={() => setStatus('')}>
            {t('All')} · {Object.values(counts).reduce((a, b) => a + (b ?? 0), 0)}
          </Button>
          {JOB_STATUSES.filter((s) => counts[s]).map((s) => (
            <Button key={s} size="sm" variant={status === s ? 'secondary' : 'outline'} onClick={() => setStatus(s)}>
              {t(JOB_STATUS_LABELS[s])} · {counts[s]}
            </Button>
          ))}
        </div>
      )}

      {jobs.isLoading ? (
        <Skeleton className="h-64" />
      ) : jobs.isError ? (
        <p className="text-sm text-destructive">{errorMessage(jobs.error)}</p>
      ) : list.length === 0 ? (
        <EmptyState icon={BriefcaseIcon} title={t('No jobs')} description={t('Create a job with New job, or change the dates and filters.')} />
      ) : view === 'board' ? (
        <div className="grid gap-3 lg:grid-cols-5">
          {BOARD.map((col) => {
            const items = list.filter((j) => col.statuses.includes(j.status));
            return (
              <div key={col.key} className="min-w-0 space-y-2 rounded-lg bg-muted/50 p-2">
                <div className="flex items-center justify-between px-1 text-sm font-semibold">
                  {t(col.label)} <Badge variant="neutral">{items.length}</Badge>
                </div>
                {items.map((j) => (
                  <JobCard key={j.id} job={j} showDay={multiDay} onOpen={() => onOpen(j.id)} />
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                {assignMany && (
                  <TableHead className="w-8">
                    <Checkbox
                      aria-label={t('Tick all')}
                      checked={list.length > 0 && list.filter((j) => OPEN_FOR_ASSIGN.includes(j.status)).every((j) => ticked.has(j.id))}
                      onCheckedChange={(c) => setTicked(c ? new Set(list.filter((j) => OPEN_FOR_ASSIGN.includes(j.status)).map((j) => j.id)) : new Set())}
                    />
                  </TableHead>
                )}
                <TableHead>{t('Job')}</TableHead>
                <TableHead>{t('When')}</TableHead>
                <TableHead>{t('Customer / place')}</TableHead>
                <TableHead>{t('Staff')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead className="text-right">{t('Proof')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((j) => (
                <TableRow key={j.id} className="cursor-pointer" onClick={() => onOpen(j.id)}>
                  {assignMany && (
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {OPEN_FOR_ASSIGN.includes(j.status) && (
                        <Checkbox
                          aria-label={t('Tick {{n}}', { n: j.number })}
                          checked={ticked.has(j.id)}
                          onCheckedChange={(c) => {
                            const next = new Set(ticked);
                            if (c) next.add(j.id);
                            else next.delete(j.id);
                            setTicked(next);
                          }}
                        />
                      )}
                    </TableCell>
                  )}
                  <TableCell>
                    <div className="font-medium">
                      {j.number} · {j.title}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <span className="size-2 rounded-full" style={{ background: j.typeColor }} aria-hidden />
                      {j.typeName}
                      {j.priority !== 'NORMAL' && <span> · {t(JOB_PRIORITY_LABELS[j.priority])}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {multiDay && <div>{j.day}</div>}
                    <div className="text-muted-foreground">{windowText(j, t('Any time'))}</div>
                  </TableCell>
                  <TableCell className="max-w-64 truncate">{j.customerName ?? j.contactName ?? j.address ?? '—'}</TableCell>
                  <TableCell>{j.assigneeName ?? <span className="text-muted-foreground">{t('Not assigned')}</span>}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <JobStatusBadge status={j.status} />
                      {j.late && <Badge variant="warning">{t('Late')}</Badge>}
                      {j.awayFromPlace && <Badge variant="destructive">{t('Away from place')}</Badge>}
                      {j.doneTooFast && <Badge variant="warning">{t('Too fast')}</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {[j.photoCount ? t('{{n}} photos', { n: j.photoCount }) : null, j.hasSignature ? t('signed') : null, j.otpVerified ? t('code ✓') : null].filter(Boolean).join(' · ') || '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

function JobCard({ job: j, showDay, onOpen }: { job: JobDto; showDay: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onOpen} className="w-full space-y-1 rounded-md border border-l-4 bg-card p-2 text-left text-sm shadow-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" style={{ borderLeftColor: j.typeColor }}>
      <div className="flex items-start justify-between gap-1">
        <span className="font-medium">{j.title}</span>
        {j.priority === 'URGENT' || j.priority === 'HIGH' ? <Badge variant="destructive">{t(JOB_PRIORITY_LABELS[j.priority])}</Badge> : null}
      </div>
      <div className="text-xs text-muted-foreground">
        {j.number} · {showDay ? `${j.day} · ` : ''}
        {windowText(j, t('Any time'))}
      </div>
      {(j.customerName || j.address) && <div className="truncate text-xs">{j.customerName ?? j.address}</div>}
      <div className="flex flex-wrap items-center gap-1">
        <JobStatusBadge status={j.status} />
        {j.late && <Badge variant="warning">{t('Late')}</Badge>}
        {j.awayFromPlace && <Badge variant="destructive">{t('Away from place')}</Badge>}
        {j.doneTooFast && <Badge variant="warning">{t('Too fast')}</Badge>}
        <span className="ml-auto text-xs text-muted-foreground">{j.assigneeName ?? t('Not assigned')}</span>
      </div>
    </button>
  );
}

function JobsMap({ from, to, onOpen }: { from: string; to: string; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const { map, unsupported } = useBasemap(ref);
  const jobs = useJobs({ from, to });
  const staff = useJobStaff();
  const [showStaff, setShowStaff] = useState(true);
  const [names, setNames] = useState(true);
  const [full, setFull] = useState(false);
  const bounds = useRef<maplibregl.LngLatBounds | null>(null);
  const fittedFor = useRef('');

  // Zoom + / − buttons (and pinch / scroll as before).
  useEffect(() => {
    if (!map) return;
    const nav = new maplibregl.NavigationControl({ showCompass: false });
    map.addControl(nav, 'top-right');
    return () => {
      try {
        map.removeControl(nav);
      } catch {
        /* map removed */
      }
    };
  }, [map]);

  // Full screen: the browser's own full screen for this map card; Esc leaves it.
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement && document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => {
    const id = setTimeout(() => map?.resize(), 120);
    return () => clearTimeout(id);
  }, [full, map]);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void box.current?.requestFullscreen().catch(() => toast.error(t('Full screen is not available in this browser')));
  };
  const fitAll = (duration = 400) => {
    if (!map || !bounds.current || bounds.current.isEmpty()) return;
    try {
      map.fitBounds(bounds.current, { padding: 70, maxZoom: 15, duration });
    } catch {
      /* map removed */
    }
  };

  const list = jobs.data?.jobs ?? [];
  const placed = list.filter((j) => j.lat !== null && j.lng !== null);
  useEffect(() => {
    if (!map) return;
    const markers: maplibregl.Marker[] = [];
    const b = new maplibregl.LngLatBounds();
    for (const j of placed) {
      const done = j.status === 'COMPLETED';
      const closed = ['FAILED', 'CANCELLED', 'REJECTED'].includes(j.status);
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `${j.number} · ${j.customerName ?? j.title} · ${t(JOB_STATUS_LABELS[j.status])}${j.assigneeName ? ` · ${j.assigneeName}` : ''}`;
      el.setAttribute('aria-label', el.title);
      el.className = 'flex items-center gap-1 rounded-full border-2 border-white py-0.5 pr-2 pl-0.5 text-[11px] font-semibold text-white shadow-md hover:scale-105';
      el.style.background = done ? '#16a34a' : closed ? '#9ca3af' : j.typeColor;
      if (!names) el.className = 'size-5 rounded-full border-2 border-white shadow-md hover:scale-110';
      else {
        const dot = document.createElement('span');
        dot.className = 'flex size-4 items-center justify-center rounded-full bg-white/30 text-[10px]';
        dot.textContent = done ? '✓' : closed ? '×' : '';
        const label = document.createElement('span');
        label.className = 'max-w-36 truncate';
        label.textContent = j.customerName ?? j.title;
        el.append(dot, label);
      }
      el.onclick = () => onOpen(j.id);
      markers.push(new maplibregl.Marker({ element: el, anchor: names ? 'left' : 'center' }).setLngLat([j.lng!, j.lat!]).addTo(map));
      b.extend([j.lng!, j.lat!]);
    }
    if (showStaff)
      for (const s of staff.data ?? []) {
        if (s.lat === null || s.lng === null) continue;
        const el = document.createElement('div');
        el.className = `rounded-full border px-2 py-0.5 text-xs font-medium shadow ${s.stale ? 'bg-muted text-muted-foreground' : 'bg-card'}`;
        el.textContent = `${s.stale ? '○' : '●'} ${s.name}`;
        el.title = `${s.name} · ${t('{{n}} open today', { n: s.openToday })}${s.stale ? ` · ${t('no recent location')}` : ''}`;
        markers.push(new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -6] }).setLngLat([s.lng, s.lat]).addTo(map));
        b.extend([s.lng, s.lat]);
      }
    bounds.current = b;
    // Fit once per date range, not on every refresh, so a map you zoomed into stays where you put it.
    const key = `${from}|${to}|${showStaff}`;
    if (fittedFor.current !== key && !b.isEmpty()) {
      fittedFor.current = key;
      fitAll(300);
    }
    return () => markers.forEach((m) => m.remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, jobs.data, staff.data, showStaff, names, onOpen, t, from, to]);

  const btn = 'flex size-[29px] items-center justify-center bg-white text-[#333] hover:bg-[#f2f2f2] dark:bg-card dark:text-foreground dark:hover:bg-muted';
  return (
    <Card ref={box} className={cn('relative overflow-hidden p-0', full ? 'h-dvh rounded-none' : 'h-[calc(100dvh-300px)] min-h-[480px]')}>
      <div ref={ref} className="h-full w-full" role="region" aria-label={t('Jobs map')} />
      <div className="absolute top-2 left-2 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 rounded-md border bg-card/95 px-2 py-1 text-sm shadow-sm">
          <Switch checked={showStaff} onCheckedChange={setShowStaff} /> {t('Show staff')}
        </label>
        <label className="flex items-center gap-2 rounded-md border bg-card/95 px-2 py-1 text-sm shadow-sm">
          <Switch checked={names} onCheckedChange={setNames} /> {t('Customer names')}
        </label>
        <span className="rounded-md border bg-card/95 px-2 py-1 text-xs text-muted-foreground shadow-sm">
          {t('{{n}} jobs on the map', { n: placed.length })}
          {list.length > placed.length ? ` · ${t('{{n}} without a map pin', { n: list.length - placed.length })}` : ''}
        </span>
      </div>
      {/* Under MapLibre's zoom buttons: fit everything, full screen. */}
      <div className="absolute top-[78px] right-[10px] flex flex-col overflow-hidden rounded-[4px] shadow-[0_0_0_2px_rgba(0,0,0,0.1)]">
        <button type="button" className={btn} onClick={() => fitAll()} title={t('Show all jobs')} aria-label={t('Show all jobs')}>
          <LocateFixedIcon className="size-4" />
        </button>
        <button type="button" className={cn(btn, 'border-t border-black/10')} onClick={toggleFull} title={full ? t('Exit full screen') : t('Full screen')} aria-label={full ? t('Exit full screen') : t('Full screen')}>
          {full ? <MinimizeIcon className="size-4" /> : <MaximizeIcon className="size-4" />}
        </button>
      </div>
      <div className="absolute bottom-6 left-2 flex flex-wrap gap-x-3 gap-y-1 rounded-md border bg-card/95 px-2 py-1 text-xs shadow-sm">
        <span className="flex items-center gap-1"><span className="size-3 rounded-full bg-primary" /> {t('Open (job type colour)')}</span>
        <span className="flex items-center gap-1"><span className="size-3 rounded-full bg-[#16a34a]" /> {t('Done')}</span>
        <span className="flex items-center gap-1"><span className="size-3 rounded-full bg-[#9ca3af]" /> {t('Not done / cancelled')}</span>
        {showStaff && <span>● {t('Staff now')} · ○ {t('no recent location')}</span>}
      </div>
      {unsupported && <div className="absolute inset-0 flex items-center justify-center bg-muted p-6 text-center text-sm text-muted-foreground">{t("The map can't be shown because WebGL is turned off or not supported in this browser.")}</div>}
    </Card>
  );
}

const pick = (row: Record<string, unknown>, ...names: string[]) => {
  const keys = Object.keys(row);
  for (const n of names) {
    const k = keys.find((x) => x.trim().toLowerCase() === n);
    if (k && String(row[k]).trim()) return String(row[k]).trim();
  }
  return null;
};

function CustomersTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const customers = useJobCustomers(dq, true);
  const [edit, setEdit] = useState<JobCustomerDto | null | undefined>(undefined);
  const [del, setDel] = useState<JobCustomerDto | null>(null);
  const [preview, setPreview] = useState<{ rows: unknown[]; result: Awaited<ReturnType<typeof jobsApi.importCustomers>> } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const remove = useJobsMutation((id: string) => jobsApi.deleteCustomer(id));
  const imp = useJobsMutation((v: { rows: unknown[]; commit: boolean }) => jobsApi.importCustomers(v.rows, v.commit));

  const readFile = async (file: File) => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const raw = ws ? XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { raw: false, defval: '' }) : [];
      const rows = raw
        .map((r) => {
          const lat = Number(pick(r, 'latitude', 'lat'));
          const lng = Number(pick(r, 'longitude', 'lng', 'long'));
          return {
            name: pick(r, 'name', 'customer', 'customer name') ?? '',
            contactName: pick(r, 'contact', 'contact name'),
            mobile: pick(r, 'mobile', 'phone', 'mobile number'),
            email: pick(r, 'email', 'e-mail'),
            address: pick(r, 'address'),
            lat: Number.isFinite(lat) && lat ? lat : null,
            lng: Number.isFinite(lng) && lng ? lng : null,
            notes: pick(r, 'notes', 'note'),
          };
        })
        .filter((r) => r.name);
      if (!rows.length) throw new Error(t('No rows found. The sheet needs a "Name" column.'));
      const result = await jobsApi.importCustomers(rows, false);
      setPreview({ rows, result });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const list = customers.data ?? [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, mobile, address')} className="w-72" />
        {can('jobs', 'create') && (
          <div className="ml-auto flex gap-2">
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <UploadIcon /> {t('Import Excel')}
            </Button>
            <Button onClick={() => setEdit(null)}>
              <PlusIcon /> {t('New customer')}
            </Button>
          </div>
        )}
      </div>
      {preview && (
        <Card className="space-y-2 p-3">
          <p className="text-sm">
            {t('{{n}} new, {{u}} to update, {{e}} with errors.', {
              n: preview.result.rows.filter((r) => r.action === 'NEW').length,
              u: preview.result.rows.filter((r) => r.action === 'UPDATE').length,
              e: preview.result.rows.filter((r) => r.action === 'ERROR').length,
            })}
          </p>
          {preview.result.rows
            .filter((r) => r.action === 'ERROR')
            .slice(0, 10)
            .map((r) => (
              <p key={r.row} className="text-xs text-destructive">
                {t('Row {{row}}', { row: r.row })}: {r.name} — {r.error}
              </p>
            ))}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={imp.isPending}
              onClick={() =>
                imp.mutate(
                  { rows: preview.rows, commit: true },
                  {
                    onSuccess: (r) => {
                      toast.success(t('{{c}} added, {{u}} updated', { c: r.created, u: r.updated }));
                      setPreview(null);
                    },
                    onError: (e) => toast.error(errorMessage(e)),
                  },
                )
              }
            >
              {imp.isPending && <Spinner />}
              {t('Import')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>
              {t('Cancel')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('Columns: Name, Contact, Mobile, Email, Address, Latitude, Longitude, Notes. Same name + mobile updates the customer.')}</p>
        </Card>
      )}
      {customers.isLoading ? (
        <Skeleton className="h-48" />
      ) : list.length === 0 ? (
        <EmptyState icon={BriefcaseIcon} title={t('No customers yet')} description={t('Add the customers or sites your staff visit, or import them from Excel.')} />
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Name')}</TableHead>
                <TableHead>{t('Contact')}</TableHead>
                <TableHead>{t('Address')}</TableHead>
                <TableHead>{t('On map')}</TableHead>
                <TableHead className="text-right">{t('Jobs')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((c) => (
                <TableRow key={c.id} className={cn(!c.isActive && 'opacity-50')}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell>{[c.contactName, c.mobile].filter(Boolean).join(' · ') || '—'}</TableCell>
                  <TableCell className="max-w-72 truncate">{c.address ?? '—'}</TableCell>
                  <TableCell>{c.lat !== null ? t('Yes') : <span className="text-warning">{t('No place')}</span>}</TableCell>
                  <TableCell className="text-right">{c.jobCount ?? 0}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {can('jobs', 'edit') && (
                      <Button size="icon" variant="ghost" aria-label={t('Edit')} onClick={() => setEdit(c)}>
                        <PencilIcon />
                      </Button>
                    )}
                    {can('jobs', 'delete') && c.isActive && (
                      <Button size="icon" variant="ghost" aria-label={t('Remove')} onClick={() => setDel(c)}>
                        <Trash2Icon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <CustomerDialog open={edit !== undefined} onOpenChange={(o) => !o && setEdit(undefined)} customer={edit ?? null} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title={t('Remove {{name}}?', { name: del?.name ?? '' })}
        description={t('It is hidden from new jobs. Old jobs keep it.')}
        destructive
        pending={remove.isPending}
        onConfirm={() => del && remove.mutate(del.id, { onSuccess: () => setDel(null), onError: (e) => toast.error(errorMessage(e)) })}
      />
    </div>
  );
}


function RecurringTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const plans = useJobPlans();
  const staff = useJobStaff(null);
  const [del, setDel] = useState<JobPlanDto | null>(null);
  const update = useJobsMutation((v: { id: string; b: { isActive?: boolean; endDay?: string | null; assigneeId?: string | null } }) => jobsApi.updatePlan(v.id, v.b));
  const remove = useJobsMutation((id: string) => jobsApi.deletePlan(id));
  const rows = plans.data ?? [];
  const fail = (e: unknown) => toast.error(errorMessage(e));
  if (plans.isLoading) return <Skeleton className="h-40" />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t('AMC contracts and regular visits. To add one, open a job and press Make it recurring. Each job is made 7 days before its date.')}</p>
      {rows.length === 0 ? (
        <EmptyState icon={RepeatIcon} title={t('No recurring jobs yet')} description={t('Open a job and press Make it recurring.')} />
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Job')}</TableHead>
                <TableHead>{t('Customer')}</TableHead>
                <TableHead>{t('How often')}</TableHead>
                <TableHead>{t('Next')}</TableHead>
                <TableHead>{t('Until')}</TableHead>
                <TableHead>{t('Staff')}</TableHead>
                <TableHead className="text-right">{t('Made')}</TableHead>
                <TableHead>{t('On')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id} className={cn(!p.isActive && 'opacity-60')}>
                  <TableCell>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">{p.typeName ?? '—'}</div>
                  </TableCell>
                  <TableCell>{p.customerName ?? '—'}</TableCell>
                  <TableCell>{t(JOB_PLAN_EVERY_LABELS[p.every])}</TableCell>
                  <TableCell className="whitespace-nowrap">{p.finished ? <Badge variant="muted">{t('Finished')}</Badge> : p.nextDay}</TableCell>
                  <TableCell>
                    {can('jobs', 'edit') ? (
                      <Input type="date" value={p.endDay ?? ''} min={p.startDay} className="h-8 w-36" onChange={(e) => update.mutate({ id: p.id, b: { endDay: e.target.value || null } }, { onError: fail })} aria-label={t('Until')} />
                    ) : (
                      (p.endDay ?? '—')
                    )}
                  </TableCell>
                  <TableCell>
                    {can('jobs', 'edit') ? (
                      <Select value={p.assigneeId ?? 'none'} onValueChange={(v) => update.mutate({ id: p.id, b: { assigneeId: v === 'none' ? null : v } }, { onError: fail })}>
                        <SelectTrigger className="h-8 w-40">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t('Not assigned')}</SelectItem>
                          {(staff.data ?? []).map((s) => (
                            <SelectItem key={s.objectId} value={s.objectId}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      (p.assigneeName ?? t('Not assigned'))
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.jobsCreated}</TableCell>
                  <TableCell>
                    <Switch checked={p.isActive} disabled={!can('jobs', 'edit')} onCheckedChange={(v) => update.mutate({ id: p.id, b: { isActive: v } }, { onError: fail })} aria-label={t('On')} />
                  </TableCell>
                  <TableCell className="text-right">
                    {can('jobs', 'delete') && (
                      <Button size="icon" variant="ghost" aria-label={t('Remove')} onClick={() => setDel(p)}>
                        <Trash2Icon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title={t('Stop this recurring job?')}
        description={t('No more jobs will be made. Jobs already made stay.')}
        confirmLabel={t('Stop')}
        onConfirm={() => del && remove.mutate(del.id, { onSuccess: () => setDel(null), onError: fail })}
      />
    </div>
  );
}

function TypesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const types = useJobTypes();
  const [edit, setEdit] = useState<JobTypeDto | null | undefined>(undefined);
  const [del, setDel] = useState<JobTypeDto | null>(null);
  const remove = useJobsMutation((id: string) => jobsApi.deleteType(id));
  const proofLine = (x: JobTypeDto) =>
    [
      x.proof.photo === 'REQUIRED' ? t('{{n}} photo(s)', { n: x.proof.minPhotos }) : null,
      x.proof.note === 'REQUIRED' ? t('note') : null,
      x.proof.signature === 'REQUIRED' ? t('signature') : null,
      x.proof.customerOtp === 'REQUIRED' ? t('customer code') : null,
      x.proof.placeCheck === 'BLOCK' ? t('at the place') : x.proof.placeCheck === 'FLAG' ? t('place checked') : null,
    ]
      .filter(Boolean)
      .join(' · ') || t('Nothing required');
  return (
    <div className="space-y-3">
      {can('jobs', 'edit') && (
        <div className="flex justify-end">
          <Button onClick={() => setEdit(null)}>
            <PlusIcon /> {t('New job type')}
          </Button>
        </div>
      )}
      {types.isLoading ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(types.data ?? []).map((x) => (
            <Card key={x.id} className={cn('space-y-2 border-l-4 p-4', !x.isActive && 'opacity-60')} style={{ borderLeftColor: x.color }}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{x.name}</div>
                  <div className="text-xs text-muted-foreground">{t('{{n}} min on site', { n: x.durationMin })}</div>
                </div>
                {!x.isActive && <Badge variant="muted">{t('Archived')}</Badge>}
              </div>
              <p className="text-sm">
                <span className="text-muted-foreground">{t('Needed to complete')}: </span>
                {proofLine(x)}
              </p>
              <p className="text-sm">
                <span className="text-muted-foreground">{t('Form')}: </span>
                {x.fields.length ? x.fields.map((f) => f.label).join(', ') : t('none')}
              </p>
              <p className="text-sm">
                <span className="text-muted-foreground">{t('Customer messages')}: </span>
                {x.notify.channels.length ? x.notify.channels.join(', ') : t('off')}
              </p>
              {can('jobs', 'edit') && (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => setEdit(x)}>
                    <PencilIcon /> {t('Edit')}
                  </Button>
                  {can('jobs', 'delete') && x.isActive && (
                    <Button size="sm" variant="ghost" onClick={() => setDel(x)}>
                      <Trash2Icon /> {t('Remove')}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <JobTypeDialog open={edit !== undefined} onOpenChange={(o) => !o && setEdit(undefined)} type={edit ?? null} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title={t('Remove job type {{name}}?', { name: del?.name ?? '' })}
        description={t('If jobs already use it, it is archived instead, so their history stays.')}
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          del &&
          remove.mutate(del.id, {
            onSuccess: (r) => {
              setDel(null);
              toast.success(r.archived ? t('Archived') : t('Removed'));
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </div>
  );
}

function SummaryTab({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const s = useJobSummary(from, to);
  const rows = s.data?.rows ?? [];
  const total = useMemo(() => rows.reduce((a, r) => ({ total: a.total + r.total, completed: a.completed + r.completed, failed: a.failed + r.failed, late: a.late + r.late, km: a.km + r.travelKm }), { total: 0, completed: 0, failed: 0, late: 0, km: 0 }), [rows]);
  if (s.isLoading) return <Skeleton className="h-48" />;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-5">
        {[
          [t('Jobs'), total.total],
          [t('Completed'), total.completed],
          [t('Not done'), total.failed],
          [t('Late'), total.late],
          [t('Travel km'), Math.round(total.km * 10) / 10],
        ].map(([l, v]) => (
          <Card key={String(l)} className="p-3">
            <div className="text-xs text-muted-foreground">{l}</div>
            <div className="text-2xl font-semibold tabular-nums">{v}</div>
          </Card>
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={BriefcaseIcon} title={t('No jobs in these dates')} />
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Staff')}</TableHead>
                <TableHead className="text-right">{t('Jobs')}</TableHead>
                <TableHead className="text-right">{t('Completed')}</TableHead>
                <TableHead className="text-right">{t('Not done')}</TableHead>
                <TableHead className="text-right">{t('Open')}</TableHead>
                <TableHead className="text-right">{t('Late')}</TableHead>
                <TableHead className="text-right">{t('Avg. on site')}</TableHead>
                <TableHead className="text-right">{t('Travel km')}</TableHead>
                <TableHead className="text-right">{t('Rating')}</TableHead>
                <TableHead className="text-right" title={t('Completed jobs finished within their time')}>{t('On time')}</TableHead>
                <TableHead className="text-right" title={t('Completed out of completed + not done')}>{t('Success')}</TableHead>
                <TableHead className="text-right" title={t('Completed jobs per working day')}>{t('Per day')}</TableHead>
                <TableHead className="text-right" title={t('Arrived or completed away from the job place')}>{t('Away')}</TableHead>
                <TableHead className="text-right" title={t('Arrived and completed within a minute')}>{t('Too fast')}</TableHead>
                <TableHead className="text-right">{t('Collected ₹')}</TableHead>
                <TableHead className="text-right">{t('Orders ₹')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.objectId ?? 'none'}>
                  <TableCell className="font-medium">{r.objectId ? r.name : t('Not assigned')}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.total}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.completed}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.failed}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.open}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.late}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.avgOnSiteMin === null ? '—' : t('{{n}} min', { n: r.avgOnSiteMin })}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.travelKm}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.avgRating === null ? (
                      '—'
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        {r.avgRating} <StarIcon className="size-3 fill-warning text-warning" />
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.onTimePct === null ? '—' : `${r.onTimePct}%`}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.donePct === null ? '—' : `${r.donePct}%`}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.perDay ?? '—'}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', r.away > 0 && 'font-medium text-destructive')}>{r.away}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', r.tooFast > 0 && 'font-medium text-warning')}>{r.tooFast}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.collected ? r.collected.toLocaleString('en-IN') : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.orders ? r.orders.toLocaleString('en-IN') : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

function SettingsTab() {
  const { t } = useTranslation();
  const s = useJobSettings();
  const [v, setV] = useState<JobSettingsDto | null>(null);
  const [reasonsText, setReasonsText] = useState<string | null>(null);
  const save = useJobsMutation((b: JobSettingsDto) => jobsApi.saveSettings(b));
  useEffect(() => {
    if (s.data) setV(s.data);
  }, [s.data]);
  if (!v) return <Skeleton className="h-40" />;
  const row = (key: 'staffCanCreate' | 'staffCanReject' | 'autoArrive' | 'assignMany' | 'cashHandover', title: string, hint: string) => (
    <label className="flex items-start gap-3">
      <Switch checked={!!v[key]} onCheckedChange={(c) => setV({ ...v, [key]: c })} className="mt-0.5" />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <Card className="max-w-2xl space-y-4 p-4">
      {row('staffCanCreate', t('Staff can add their own jobs'), t('For walk-in visits. They wait for your approval before counting.'))}
      {row('staffCanReject', t('Staff can hand back a job'), t('With a reason. The job goes back to “To assign”.'))}
      {row('autoArrive', t('Arrival by GPS'), t('The job turns “Arrived” when the phone reaches the job’s place.'))}
      {row('assignMany', t('Assign many jobs at once'), t('Tick jobs in the list and give them to one person in one go, with the nearest staff shown first. You can also set the visiting order (Plan a route); the phone keeps it.'))}
      {row('cashHandover', t('Cash handover'), t('A page with the cash each person collected each day, and “Mark received” when they hand it in.'))}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t('Company UPI ID')}</span>
          <Input value={v.upiId ?? ''} placeholder="shopname@okaxis" onChange={(e) => setV({ ...v, upiId: e.target.value.trim() })} />
          <span className="block text-xs text-muted-foreground">{t('Staff can show a UPI QR with the exact amount; the money comes straight to this account. Leave empty for no QR.')}</span>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t('Name customers see')}</span>
          <Input value={v.upiName ?? ''} maxLength={50} onChange={(e) => setV({ ...v, upiName: e.target.value })} />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium">{t('Reasons for “Could not complete”')}</span>
        <span className="block text-xs text-muted-foreground">{t('Staff tap one of these on the phone. One reason per line, up to 12. Leave empty to use the standard list.')}</span>
        <textarea
          className="min-h-32 w-full rounded-md border bg-background px-3 py-2 text-sm"
          value={reasonsText ?? v.failReasons.join('\n')}
          placeholder={DEFAULT_FAIL_REASONS.join('\n')}
          onChange={(e) => setReasonsText(e.target.value)}
        />
      </label>
      <label className="block max-w-xs space-y-1">
        <span className="text-sm font-medium">{t('Job number prefix')}</span>
        <Input value={v.numberPrefix} onChange={(e) => setV({ ...v, numberPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8) })} />
      </label>
      <Button disabled={save.isPending} onClick={() => save.mutate({ ...v, failReasons: reasonsText === null ? v.failReasons : reasonsText.split('\n').map((r) => r.trim()).filter(Boolean).slice(0, 12) }, { onSuccess: () => (setReasonsText(null), toast.success(t('Saved'))), onError: (e) => toast.error(errorMessage(e)) })}>
        {save.isPending && <Spinner />}
        {t('Save')}
      </Button>
    </Card>
  );
}

