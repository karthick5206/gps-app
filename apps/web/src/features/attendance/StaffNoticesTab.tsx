import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { holidayError, NOTICE_BODY_MAX, NOTICE_TITLE_MAX, noticeError, type CompanyHolidayDto, type NoticeAudience, type StaffNoticeDto, type StaffNoticeSeenDto } from '@veetracer/shared';
import { CalendarDaysIcon, EyeIcon, MegaphoneIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { MultiSelect } from '@/components/ui/multi-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { named, useEntityOptions } from '@/features/masters/use-options';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

const ALL_BRANCHES = '__all__';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "2026-12-23T10:30" for a datetime-local input, in local time. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => new Date(v).toISOString();

// ───────────── Notices ─────────────

function NoticeDialog({ notice, onClose }: { notice: StaffNoticeDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const branches = useEntityOptions<{ id: string; name: string }>('/branches', named, { enabled: can('branches') });
  const [staffQ, setStaffQ] = useState('');
  const staff = useEntityOptions<{ id: string; name: string }>('/objects', named, { q: staffQ, params: { type: 'PERSON' } });
  const [title, setTitle] = useState(notice?.title ?? '');
  const [body, setBody] = useState(notice?.body ?? '');
  const [important, setImportant] = useState(notice?.important ?? false);
  const [mustRead, setMustRead] = useState(notice?.mustRead ?? false);
  const [audience, setAudience] = useState<NoticeAudience>(notice?.audience ?? 'ALL');
  const [branchIds, setBranchIds] = useState<string[]>(notice?.branchIds ?? []);
  const [objectIds, setObjectIds] = useState<string[]>(notice?.objectIds ?? []);
  const [startNow, setStartNow] = useState(!notice);
  const [startsAt, setStartsAt] = useState(notice ? toLocalInput(notice.startsAt) : toLocalInput(new Date().toISOString()));
  const [hasEnd, setHasEnd] = useState(!!notice?.endsAt);
  const [endsAt, setEndsAt] = useState(notice?.endsAt ? toLocalInput(notice.endsAt) : toLocalInput(new Date(Date.now() + 7 * 86_400_000).toISOString()));
  const payload = {
    title,
    body,
    important,
    mustRead,
    audience,
    branchIds: audience === 'BRANCHES' ? branchIds : [],
    objectIds: audience === 'PEOPLE' ? objectIds : [],
    startsAt: startNow ? new Date().toISOString() : startsAt ? fromLocalInput(startsAt) : '',
    endsAt: hasEnd && endsAt ? fromLocalInput(endsAt) : null,
  };
  const problem = noticeError(payload);
  const m = useMutation({
    mutationFn: () => (notice ? api.put<StaffNoticeDto>(`/attendance/notices/${notice.id}`, payload) : api.post<StaffNoticeDto>('/attendance/notices', payload)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-notices'] });
      toast.success(t(notice ? 'Saved' : 'Notice sent'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(notice ? 'Edit notice' : 'New notice')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={t('Title')} htmlFor="nt-title" hint={`${title.trim().length} / ${NOTICE_TITLE_MAX}`}>
            <Input id="nt-title" value={title} maxLength={NOTICE_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder={t('E.g. Office closed on Friday')} />
          </Field>
          <Field label={t('Message')} htmlFor="nt-body" hint={`${body.trim().length} / ${NOTICE_BODY_MAX} · ${t('Plain text')}`}>
            <Textarea id="nt-body" rows={5} value={body} maxLength={NOTICE_BODY_MAX} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-medium">{t('Important')}</span>
              <span className="block text-xs text-muted-foreground">{t('Stays pinned at the top of the Tracker Home screen until it ends.')}</span>
            </span>
            <Switch checked={important} onCheckedChange={setImportant} aria-label={t('Important')} />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-medium">{t('Must read')}</span>
              <span className="block text-xs text-muted-foreground">{t('Staff tap “I have read this”. You see who has and who hasn’t, and can remind the rest.')}</span>
            </span>
            <Switch checked={mustRead} onCheckedChange={setMustRead} aria-label={t('Must read')} />
          </label>
          <Field label={t('Who gets it')} htmlFor="nt-aud">
            <Select value={audience} onValueChange={(v) => setAudience(v as NoticeAudience)}>
              <SelectTrigger id="nt-aud" className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t('All staff')}</SelectItem>
                {can('branches') && <SelectItem value="BRANCHES">{t('Some branches')}</SelectItem>}
                <SelectItem value="PEOPLE">{t('Some people')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {audience === 'BRANCHES' && (
            <Field label={t('Branches')} htmlFor="nt-br">
              <MultiSelect id="nt-br" value={branchIds} onChange={setBranchIds} options={branches.options} loading={branches.loading} placeholder={t('Choose branches')} />
            </Field>
          )}
          {audience === 'PEOPLE' && (
            <Field label={t('People')} htmlFor="nt-ppl">
              <MultiSelect id="nt-ppl" value={objectIds} onChange={setObjectIds} options={staff.options} loading={staff.loading} onSearch={setStaffQ} placeholder={t('Choose people')} />
            </Field>
          )}
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={startNow} onCheckedChange={setStartNow} aria-label={t('Send now')} />
              {t('Send now')}
            </label>
            {!startNow && (
              <Field label={t('Starts')} htmlFor="nt-start">
                <Input id="nt-start" type="datetime-local" className="w-60" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
              </Field>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={hasEnd} onCheckedChange={setHasEnd} aria-label={t('Ends on a date')} />
              {t('Ends on a date')}
            </label>
            {hasEnd && (
              <Field label={t('Ends')} htmlFor="nt-end">
                <Input id="nt-end" type="datetime-local" className="w-60" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
              </Field>
            )}
          </div>
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {t('Staff with the Tracker app get it as a phone notification within a few minutes while tracking is on (a phone that is off gets it when it next connects), and see it on the app’s Home screen until it ends. Editing changes the text; people already told are not notified again.')}
          </p>
          {problem && (title || body) && <p className="text-xs text-destructive-fg">{t(problem)}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Close')}
          </Button>
          <Button onClick={() => m.mutate()} disabled={!!problem || m.isPending}>
            {m.isPending && <Spinner />} {t(notice ? 'Save' : 'Send notice')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SeenDialog({ notice, onClose }: { notice: StaffNoticeDto; onClose: () => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['staff-notices', 'seen', notice.id], queryFn: ({ signal }) => api.get<StaffNoticeSeenDto>(`/attendance/notices/${notice.id}/seen`, undefined, signal) });
  const remind = useMutation({ mutationFn: () => api.post<{ reminded: number }>(`/attendance/notices/${notice.id}/remind`, {}) });
  const must = !!notice.mustRead;
  const done = must ? (q.data?.seen ?? []).filter((p) => p.ackAt) : (q.data?.seen ?? []);
  const notDone = must ? [...(q.data?.seen ?? []).filter((p) => !p.ackAt).map((p) => ({ objectId: p.objectId, name: p.name })), ...(q.data?.notSeen ?? [])] : (q.data?.notSeen ?? []);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{notice.title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          {q.isPending ? (
            <Skeleton className="h-32 sm:col-span-2" />
          ) : (
            <>
              <div>
                <h4 className="mb-1 text-sm font-medium">
                  {must ? t('Read ✓') : t('Seen')} ({done.length})
                </h4>
                <ul className="space-y-1 text-sm">
                  {done.map((p) => (
                    <li key={p.objectId} className="flex justify-between gap-2">
                      <span>{p.name}</span>
                      <span className="text-xs text-muted-foreground">{when.format(Date.parse(must && p.ackAt ? p.ackAt : p.seenAt))}</span>
                    </li>
                  ))}
                  {!done.length && <li className="text-muted-foreground">—</li>}
                </ul>
              </div>
              <div>
                <h4 className="mb-1 text-sm font-medium">
                  {must ? t('Not read yet') : t('Not seen yet')} ({notDone.length})
                </h4>
                <ul className="space-y-1 text-sm">
                  {notDone.map((p) => <li key={p.objectId}>{p.name}</li>)}
                  {!notDone.length && <li className="text-muted-foreground">—</li>}
                </ul>
              </div>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          {notDone.length > 0 && (
            <Button
              variant="secondary"
              disabled={remind.isPending}
              onClick={() => remind.mutate(undefined, { onSuccess: (r) => toast.success(t('Reminded {{n}} people', { n: r.reminded })), onError: (e) => toast.error(errorMessage(e)) })}
            >
              {remind.isPending && <Spinner />}
              {t('Remind the {{n}} who haven’t', { n: notDone.length })}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t('Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Plain-text notices to staff in the Tracker app, with who has seen them. */
export function NoticesTab({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['staff-notices'], queryFn: ({ signal }) => api.get<StaffNoticeDto[]>('/attendance/notices', undefined, signal), refetchInterval: 60_000 });
  const [editing, setEditing] = useState<StaffNoticeDto | 'new' | null>(null);
  const [seen, setSeen] = useState<StaffNoticeDto | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/attendance/notices/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-notices'] });
      toast.success(t('Deleted'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const now = Date.now();
  const audienceText = (n: StaffNoticeDto) => (n.audience === 'ALL' ? t('All staff') : n.audience === 'BRANCHES' ? t('{{n}} branches', { n: n.branchIds.length }) : t('{{n}} people', { n: n.objectIds.length }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-muted-foreground">{t('Announcements to staff with the Tracker app: a phone notification and a card on the app’s Home screen.')}</p>
        {canEdit && (
          <Button onClick={() => setEditing('new')}>
            <PlusIcon /> {t('New notice')}
          </Button>
        )}
      </div>
      <Card className="overflow-x-auto p-0">
        {q.isPending ? (
          <Skeleton className="m-4 h-32" />
        ) : !q.data?.length ? (
          <EmptyState icon={MegaphoneIcon} title={t('No notices yet')} description={t('E.g. “Office closed on Friday for Pongal” or “Salary credited today”.')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Notice')}</TableHead>
                <TableHead>{t('Shown')}</TableHead>
                <TableHead>{t('Who gets it')}</TableHead>
                <TableHead>{t('Seen')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((n) => {
                const ended = n.endsAt !== null && Date.parse(n.endsAt) <= now;
                const upcoming = Date.parse(n.startsAt) > now;
                return (
                  <TableRow key={n.id} className={cn(ended && 'opacity-60')}>
                    <TableCell className="max-w-md">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{n.title}</span>
                        {n.mustRead && <span className="rounded-full bg-destructive-soft px-2 py-0.5 text-xs font-medium text-destructive-fg">{t('Must read')}</span>}
                        {n.important && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning-fg">{t('Important')}</span>}
                        {ended && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t('Ended')}</span>}
                        {upcoming && <span className="rounded-full bg-info-soft px-2 py-0.5 text-xs text-info-fg">{t('Scheduled')}</span>}
                      </div>
                      <p className="line-clamp-2 text-xs whitespace-pre-line text-muted-foreground">{n.body}</p>
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap">
                      {when.format(Date.parse(n.startsAt))}
                      {n.endsAt ? ` – ${when.format(Date.parse(n.endsAt))}` : ''}
                    </TableCell>
                    <TableCell className="text-sm">{audienceText(n)}</TableCell>
                    <TableCell>
                      <Button size="sm" variant="ghost" onClick={() => setSeen(n)}>
                        <EyeIcon /> {n.mustRead ? t('Read by {{seen}} of {{total}}', { seen: n.acked ?? 0, total: n.recipients }) : t('Seen by {{seen}} of {{total}}', { seen: n.seen, total: n.recipients })}
                      </Button>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {canEdit && (
                        <span className="inline-flex gap-1">
                          <Button size="icon" variant="ghost" aria-label={t('Edit')} onClick={() => setEditing(n)}>
                            <PencilIcon />
                          </Button>
                          <Button size="icon" variant="ghost" aria-label={t('Delete')} disabled={remove.isPending} onClick={() => window.confirm(t('Delete this notice? Staff stop seeing it in the app.')) && remove.mutate(n.id)}>
                            <Trash2Icon />
                          </Button>
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      {editing && <NoticeDialog notice={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {seen && <SeenDialog notice={seen} onClose={() => setSeen(null)} />}
    </div>
  );
}

// ───────────── Holidays ─────────────

/** Company holidays for a year: a day off for everyone (or one branch); work on one counts as overtime. */
export function HolidaysTab({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const branches = useEntityOptions<{ id: string; name: string }>('/branches', named, { enabled: can('branches') });
  const q = useQuery({ queryKey: ['attendance-holidays', year], queryFn: ({ signal }) => api.get<CompanyHolidayDto[]>('/attendance/holidays', { year }, signal) });
  const [day, setDay] = useState('');
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState(ALL_BRANCHES);
  const problem = holidayError({ day, name });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['attendance-holidays'] });
    void qc.invalidateQueries({ queryKey: ['attendance'] });
    void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
  };
  const add = useMutation({
    mutationFn: () => api.post<CompanyHolidayDto>('/attendance/holidays', { day, name, branchId: branchId === ALL_BRANCHES ? null : branchId }),
    onSuccess: (h) => {
      done();
      setName('');
      setDay('');
      if (h.day.slice(0, 4) !== year) setYear(h.day.slice(0, 4));
      toast.success(t('Holiday added'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/attendance/holidays/${id}`),
    onSuccess: () => {
      done();
      toast.success(t('Deleted'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-sm text-muted-foreground">{t('On a holiday nobody is marked late or absent. Anyone who works that day has the time counted as overtime (when overtime is on). Staff see coming holidays in the Tracker app.')}</p>
      {canEdit && (
        <Card className="flex flex-wrap items-end gap-3 p-4">
          <Field label={t('Date')} htmlFor="hol-day">
            <Input id="hol-day" type="date" className="w-44" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label={t('Holiday')} htmlFor="hol-name" className="min-w-56 flex-1">
            <Input id="hol-name" value={name} maxLength={60} placeholder={t('E.g. Pongal')} onChange={(e) => setName(e.target.value)} />
          </Field>
          {can('branches') && (
            <Field label={t('Branch')} htmlFor="hol-branch">
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger id="hol-branch" className="w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_BRANCHES}>{t('All branches')}</SelectItem>
                  {branches.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Button onClick={() => add.mutate()} disabled={!!problem || add.isPending}>
            {add.isPending ? <Spinner /> : <PlusIcon />} {t('Add holiday')}
          </Button>
        </Card>
      )}
      <div className="flex items-center gap-2">
        <label htmlFor="hol-year" className="text-sm font-medium">
          {t('Year')}
        </label>
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger id="hol-year" className="w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card className="overflow-x-auto p-0">
        {q.isPending ? (
          <Skeleton className="m-4 h-32" />
        ) : !q.data?.length ? (
          <EmptyState icon={CalendarDaysIcon} title={t('No holidays for {{year}}', { year })} description={canEdit ? t('Add your company’s holidays above.') : undefined} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Date')}</TableHead>
                <TableHead>{t('Day')}</TableHead>
                <TableHead>{t('Holiday')}</TableHead>
                <TableHead>{t('Branch')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((h) => (
                <TableRow key={h.id}>
                  <TableCell className="whitespace-nowrap tabular-nums">{dayFmt.format(Date.parse(`${h.day}T00:00:00Z`))}</TableCell>
                  <TableCell>{t(WEEKDAYS[new Date(`${h.day}T12:00:00Z`).getUTCDay()])}</TableCell>
                  <TableCell className="font-medium">{h.name}</TableCell>
                  <TableCell>{h.branchName ?? t('All branches')}</TableCell>
                  <TableCell className="text-right">
                    {canEdit && (
                      <Button size="icon" variant="ghost" aria-label={t('Delete')} disabled={remove.isPending} onClick={() => window.confirm(t('Delete the holiday {{name}} on {{day}}?', { name: h.name, day: h.day })) && remove.mutate(h.id)}>
                        <Trash2Icon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
