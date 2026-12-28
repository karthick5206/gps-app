import { STAFF_EXPENSE_CATEGORY_LABELS, STAFF_EXPENSE_STATUS_LABELS, type StaffExpenseDto, JOB_PLAN_EVERY_LABELS, JOB_PRIORITY_LABELS, type JobPlanDto, JOB_STATUS_LABELS, JOB_STATUSES, type JobCustomerDto, type JobDto, type JobSettingsDto, type JobStatus, type JobTypeDto } from '@veetracer/shared';
import maplibregl from 'maplibre-gl';
import { BriefcaseIcon, ImageIcon, ReceiptIcon, RepeatIcon, ChevronLeftIcon, ChevronRightIcon, ColumnsIcon, ListIcon, PencilIcon, PlusIcon, StarIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import { errorMessage, fetchBlob } from '@/lib/api';
import { cn } from '@/lib/utils';
import { jobsApi, useStaffExpenses, useJobPlans, useJobCustomers, useJobs, useJobSettings, useJobsMutation, useJobStaff, useJobSummary, useJobTypes } from './api';
import { CustomerDialog, JobDetailSheet, JobFormDialog, JobStatusBadge, JobTypeDialog, windowText } from './JobDialogs';

type Tab = 'jobs' | 'map' | 'customers' | 'types' | 'recurring' | 'expenses' | 'summary' | 'settings';
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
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
          <TabsTrigger value="map">{t('Map')}</TabsTrigger>
          <TabsTrigger value="customers">{t('Customers')}</TabsTrigger>
          <TabsTrigger value="types">{t('Job types')}</TabsTrigger>
          <TabsTrigger value="recurring">{t('Recurring')}</TabsTrigger>
          <TabsTrigger value="expenses">{t('Expenses')}</TabsTrigger>
          <TabsTrigger value="summary">{t('Summary')}</TabsTrigger>
          {can('jobs', 'edit') && <TabsTrigger value="settings">{t('Settings')}</TabsTrigger>}
        </TabsList>
      </Tabs>
      {(tab === 'jobs' || tab === 'map' || tab === 'summary' || tab === 'expenses') && <RangeBar from={from} to={to} today={today} onChange={(f, tt) => (setFrom(f), setTo(tt))} />}
      {tab === 'jobs' && <JobsTab from={from} to={to} onOpen={setOpenJob} />}
      {tab === 'map' && <JobsMap from={from} to={to} onOpen={setOpenJob} />}
      {tab === 'customers' && <CustomersTab />}
      {tab === 'types' && <TypesTab />}
      {tab === 'recurring' && <RecurringTab />}
      {tab === 'expenses' && <ExpensesTab from={from} to={to} />}
      {tab === 'summary' && <SummaryTab from={from} to={to} />}
      {tab === 'settings' && <SettingsTab />}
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

function JobsTab({ from, to, onOpen }: { from: string; to: string; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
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
  const ref = useRef<HTMLDivElement>(null);
  const { map, unsupported } = useBasemap(ref);
  const jobs = useJobs({ from, to });
  const staff = useJobStaff();
  const [showStaff, setShowStaff] = useState(true);

  useEffect(() => {
    if (!map) return;
    const markers: maplibregl.Marker[] = [];
    const bounds = new maplibregl.LngLatBounds();
    for (const j of jobs.data?.jobs ?? []) {
      if (j.lat === null || j.lng === null) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `${j.number} · ${j.title} · ${t(JOB_STATUS_LABELS[j.status])}`;
      el.setAttribute('aria-label', el.title);
      el.className = 'size-5 rounded-full border-2 border-white shadow-md';
      el.style.background = j.status === 'COMPLETED' ? '#16a34a' : ['FAILED', 'CANCELLED', 'REJECTED'].includes(j.status) ? '#9ca3af' : j.typeColor;
      el.onclick = () => onOpen(j.id);
      markers.push(new maplibregl.Marker({ element: el }).setLngLat([j.lng, j.lat]).addTo(map));
      bounds.extend([j.lng, j.lat]);
    }
    if (showStaff)
      for (const s of staff.data ?? []) {
        if (s.lat === null || s.lng === null) continue;
        const el = document.createElement('div');
        el.className = 'rounded-full border bg-card px-2 py-0.5 text-xs font-medium shadow';
        el.textContent = `● ${s.name}`;
        el.title = `${s.name} · ${t('{{n}} open today', { n: s.openToday })}`;
        markers.push(new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map));
        bounds.extend([s.lng, s.lat]);
      }
    if (!bounds.isEmpty()) {
      try {
        map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 300 });
      } catch {
        /* map removed */
      }
    }
    return () => markers.forEach((m) => m.remove());
  }, [map, jobs.data, staff.data, showStaff, onOpen, t]);

  return (
    <Card className="relative h-[calc(100dvh-300px)] min-h-[420px] overflow-hidden p-0">
      <div ref={ref} className="h-full w-full" role="region" aria-label={t('Jobs map')} />
      <label className="absolute top-2 left-2 flex items-center gap-2 rounded-md border bg-card/95 px-2 py-1 text-sm shadow-sm">
        <Switch checked={showStaff} onCheckedChange={setShowStaff} /> {t('Show staff')}
      </label>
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

function ExpensesTab({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [status, setStatus] = useState('all');
  const list = useStaffExpenses(from, to, status);
  const [reject, setReject] = useState<StaffExpenseDto | null>(null);
  const [reason, setReason] = useState('');
  const decide = useJobsMutation((v: { id: string; status: 'APPROVED' | 'REJECTED' | 'PAID' | 'PENDING'; note?: string }) => jobsApi.decideExpense(v.id, { status: v.status, note: v.note }));
  const rows = list.data ?? [];
  const sum = (s: string) => rows.filter((r) => r.status === s).reduce((n, r) => n + r.amount, 0);
  const act = (id: string, s: 'APPROVED' | 'REJECTED' | 'PAID' | 'PENDING', note?: string) =>
    decide.mutate({ id, status: s, note }, { onSuccess: () => (setReject(null), setReason('')), onError: (e) => toast.error(errorMessage(e)) });
  const openBill = (id: string) =>
    fetchBlob(`/jobs/expenses/${id}/photo`)
      .then((b) => window.open(URL.createObjectURL(b), '_blank', 'noopener'))
      .catch((e) => toast.error(errorMessage(e)));
  const canDecide = can('jobs', 'approve');
  if (list.isLoading) return <Skeleton className="h-40" />;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        {(['PENDING', 'APPROVED', 'PAID', 'REJECTED'] as const).map((s) => (
          <Card key={s} className="p-3">
            <div className="text-xs text-muted-foreground">{t(STAFF_EXPENSE_STATUS_LABELS[s])}</div>
            <div className="text-2xl font-semibold tabular-nums">₹{sum(s).toLocaleString('en-IN')}</div>
          </Card>
        ))}
      </div>
      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('All claims')}</SelectItem>
          {(['PENDING', 'APPROVED', 'PAID', 'REJECTED'] as const).map((s) => (
            <SelectItem key={s} value={s}>
              {t(STAFF_EXPENSE_STATUS_LABELS[s])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {rows.length === 0 ? (
        <EmptyState icon={ReceiptIcon} title={t('No expense claims in these dates')} description={t('Staff send claims with a bill photo from the Tracker app (Jobs → My expenses).')} />
      ) : (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Date')}</TableHead>
                <TableHead>{t('Staff')}</TableHead>
                <TableHead>{t('For')}</TableHead>
                <TableHead className="text-right">{t('Amount')}</TableHead>
                <TableHead>{t('Note')}</TableHead>
                <TableHead>{t('Bill')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">{r.day}</TableCell>
                  <TableCell>{r.name ?? '—'}</TableCell>
                  <TableCell>
                    {t(STAFF_EXPENSE_CATEGORY_LABELS[r.category])}
                    {r.jobNumber && <div className="text-xs text-muted-foreground">{t('Job {{n}}', { n: r.jobNumber })}</div>}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">₹{r.amount.toLocaleString('en-IN')}</TableCell>
                  <TableCell className="max-w-56 text-sm">
                    {r.note ?? '—'}
                    {r.decisionNote && <div className="text-xs text-muted-foreground">{t('Reply: {{n}}', { n: r.decisionNote })}</div>}
                  </TableCell>
                  <TableCell>
                    {r.hasPhoto ? (
                      <Button size="icon" variant="ghost" aria-label={t('See bill')} onClick={() => openBill(r.id)}>
                        <ImageIcon />
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{t('No bill')}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.status === 'PENDING' ? 'warning' : r.status === 'REJECTED' ? 'destructive' : r.status === 'PAID' ? 'muted' : 'success'}>{t(STAFF_EXPENSE_STATUS_LABELS[r.status])}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {canDecide && r.status === 'PENDING' && (
                      <>
                        <Button size="sm" onClick={() => act(r.id, 'APPROVED')} disabled={decide.isPending}>
                          {t('Approve')}
                        </Button>{' '}
                        <Button size="sm" variant="outline" onClick={() => setReject(r)}>
                          {t('Reject')}
                        </Button>
                      </>
                    )}
                    {canDecide && r.status === 'APPROVED' && (
                      <Button size="sm" variant="outline" onClick={() => act(r.id, 'PAID')} disabled={decide.isPending}>
                        {t('Mark paid')}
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
        open={!!reject}
        onOpenChange={(o) => !o && (setReject(null), setReason(''))}
        title={t('Reject this claim?')}
        description={
          <div className="space-y-2">
            <p>{t('Tell the staff member why. They see it in the Tracker app.')}</p>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={t('Reason')} autoFocus />
          </div>
        }
        confirmLabel={t('Reject')}
        destructive
        pending={decide.isPending}
        onConfirm={() => reject && reason.trim() && act(reject.id, 'REJECTED', reason.trim())}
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
  const save = useJobsMutation((b: JobSettingsDto) => jobsApi.saveSettings(b));
  useEffect(() => {
    if (s.data) setV(s.data);
  }, [s.data]);
  if (!v) return <Skeleton className="h-40" />;
  const row = (key: 'staffCanCreate' | 'staffCanReject' | 'autoArrive', title: string, hint: string) => (
    <label className="flex items-start gap-3">
      <Switch checked={v[key]} onCheckedChange={(c) => setV({ ...v, [key]: c })} className="mt-0.5" />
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
      <label className="block max-w-xs space-y-1">
        <span className="text-sm font-medium">{t('Job number prefix')}</span>
        <Input value={v.numberPrefix} onChange={(e) => setV({ ...v, numberPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8) })} />
      </label>
      <Button disabled={save.isPending} onClick={() => save.mutate(v, { onSuccess: () => toast.success(t('Saved')), onError: (e) => toast.error(errorMessage(e)) })}>
        {save.isPending && <Spinner />}
        {t('Save')}
      </Button>
    </Card>
  );
}

