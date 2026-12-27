import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FACE_MATCH_ON, PLACE_PROOFS, type AttendanceRowDto, type AttendanceSettingsDto, type FaceAction, type IdentityCheck, type OffsiteCheckIn, type PlaceProof, type PunchVia } from '@veetracer/shared';
import { CheckIcon, ExpandIcon, PlusIcon, QrCodeIcon, ScanFaceIcon, Trash2Icon, UploadIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { named, useEntityOptions } from '@/features/masters/use-options';
import { api, errorMessage, fetchBlob } from '@/lib/api';

type Opt = { options: { value: string; label: string }[]; loading: boolean };

const PROOF_LABEL: Record<PlaceProof, { title: string; hint: string }> = {
  GPS: { title: 'Inside the work site (GPS)', hint: 'The phone is inside one of the work sites in ②.' },
  WIFI: { title: 'Connected to the office Wi-Fi', hint: 'Android phones only. iPhones use GPS or the QR code.' },
  QR: { title: 'Scan the QR code at the office', hint: 'A code on an office screen that changes every 30 seconds, so a photo of it stops working.' },
};

/** ③ How do we know they're at work: GPS / office Wi-Fi / QR (any one is enough), and Check In from elsewhere. */
export function PlaceProofSettings({ s, set, canEdit, branches }: { s: AttendanceSettingsDto; set: (p: Partial<AttendanceSettingsDto>) => void; canEdit: boolean; branches: Opt }) {
  const { t } = useTranslation();
  const [qrOpen, setQrOpen] = useState(false);
  const proofs = s.placeProof?.length ? s.placeProof : (['GPS'] as PlaceProof[]);
  const wifi = s.officeWifi ?? [];
  const toggle = (p: PlaceProof, on: boolean) => {
    const next = on ? [...new Set([...proofs, p])] : proofs.filter((x) => x !== p);
    if (next.length) set({ placeProof: next });
  };
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {PLACE_PROOFS.map((p) => (
          <div key={p} className={cn('rounded-md border p-3', proofs.includes(p) && 'border-primary/60 bg-primary/5')}>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <Checkbox checked={proofs.includes(p)} onCheckedChange={(v) => toggle(p, v === true)} disabled={!canEdit || (proofs.length === 1 && proofs.includes(p))} className="mt-0.5" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t(PROOF_LABEL[p].title)}</span>
                <span className="block text-xs text-muted-foreground">{t(PROOF_LABEL[p].hint)}</span>
              </span>
            </label>
            {p === 'WIFI' && proofs.includes('WIFI') && (
              <div className="mt-3 space-y-2 border-t pt-3 ps-7">
                {wifi.length === 0 && <p className="text-xs text-warning-fg">{t('Add the name of your office Wi-Fi, exactly as phones show it.')}</p>}
                {wifi.map((w, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Input className="w-56" value={w.name} maxLength={64} placeholder={t('Wi-Fi name')} aria-label={t('Wi-Fi name')} disabled={!canEdit} onChange={(e) => set({ officeWifi: wifi.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                    <Select value={w.branchId ?? '__any__'} onValueChange={(v) => set({ officeWifi: wifi.map((x, j) => (j === i ? { ...x, branchId: v === '__any__' ? null : v } : x)) })} disabled={!canEdit}>
                      <SelectTrigger className="w-44" aria-label={t('Branch')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__any__">{t('Any branch')}</SelectItem>
                        {branches.options.map((b) => (
                          <SelectItem key={b.value} value={b.value}>
                            {b.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {canEdit && (
                      <Button size="icon" variant="ghost" aria-label={t('Remove')} onClick={() => set({ officeWifi: wifi.filter((_, j) => j !== i) })}>
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                ))}
                {canEdit && wifi.length < 20 && (
                  <Button size="sm" variant="outline" onClick={() => set({ officeWifi: [...wifi, { name: '', branchId: null }] })}>
                    <PlusIcon /> {t('Add Wi-Fi')}
                  </Button>
                )}
              </div>
            )}
            {p === 'QR' && proofs.includes('QR') && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 ps-7">
                <Button size="sm" variant="outline" onClick={() => setQrOpen(true)}>
                  <QrCodeIcon /> {t('Show the Check In QR')}
                </Button>
                <span className="text-xs text-muted-foreground">{t('Open it on a screen or tablet at the office entrance.')}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/40 p-3">
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-medium">{t('If they press Check In somewhere else')}</span>
          <span className="block text-xs text-muted-foreground">{t('With approval, staff give a reason and the Check In counts once you approve it.')}</span>
        </span>
        <Select value={s.offsiteCheckIn ?? 'APPROVAL'} onValueChange={(v) => set({ offsiteCheckIn: v as OffsiteCheckIn })} disabled={!canEdit}>
          <SelectTrigger className="w-48" aria-label={t('If they press Check In somewhere else')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="APPROVAL">{t('Ask me to approve')}</SelectItem>
            <SelectItem value="BLOCK">{t("Don't allow")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {qrOpen && <QrScreen branches={branches} onClose={() => setQrOpen(false)} />}
    </div>
  );
}

type PersonCheck = 'NONE' | 'SELFIE' | IdentityCheck;
const PERSON_CHECKS: { value: PersonCheck; title: string; hint: string; face?: boolean }[] = [
  { value: 'NONE', title: 'Nothing', hint: 'Only the place is checked.' },
  { value: 'SELFIE', title: 'Selfie photo', hint: 'Staff take a photo when they arrive. You look at it; nothing is compared.' },
  { value: 'FINGERPRINT', title: 'Fingerprint', hint: "The phone checks the fingerprint (or screen lock) at Check In. Nothing leaves the phone." },
  { value: 'FACE', title: 'Face check', hint: 'At Check In the face is compared with the face you approved. Staff agree to it in the app first.', face: true },
  { value: 'BOTH', title: 'Fingerprint and face check', hint: 'Both of the above at every Check In.', face: true },
];

/** ④ How do we know it's really them: one choice (selfie, fingerprint, face, both) so they never stack. */
export function PersonCheckSettings({ s, set, canEdit, selfieExtra, usesButtons, onButtons }: { s: AttendanceSettingsDto; set: (p: Partial<AttendanceSettingsDto>) => void; canEdit: boolean; selfieExtra: ReactNode; usesButtons: boolean; onButtons: () => void }) {
  const { t } = useTranslation();
  const id = s.identityCheck ?? 'NONE';
  const current: PersonCheck = id !== 'NONE' ? id : s.selfieRequired ? 'SELFIE' : 'NONE';
  const choose = (c: PersonCheck) => (c === 'SELFIE' ? set({ identityCheck: 'NONE', selfieRequired: true }) : set({ identityCheck: c as IdentityCheck, selfieRequired: false }));
  const atButtons = current === 'FINGERPRINT' || current === 'FACE' || current === 'BOTH';
  return (
    <div className="space-y-2" role="radiogroup" aria-label={t("How do we know it's really them?")}>
      {PERSON_CHECKS.filter((c) => FACE_MATCH_ON || !c.face).map((c) => (
        <div key={c.value} className={cn('rounded-md border p-3', current === c.value && 'border-primary/60 bg-primary/5')}>
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input type="radio" name="person-check" className="mt-1 accent-primary" checked={current === c.value} onChange={() => choose(c.value)} disabled={!canEdit} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t(c.title)}</span>
              <span className="block text-xs text-muted-foreground">{t(c.hint)}</span>
            </span>
          </label>
          {current === c.value && c.value === 'SELFIE' && <div className="mt-3 border-t pt-3 ps-7">{selfieExtra}</div>}
          {current === c.value && c.face && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3 ps-7">
              <span className="min-w-0 flex-1 text-sm">
                {t("If the face doesn't match")}
                <span className="block text-xs text-muted-foreground">{t('Faces are registered in the Tracker (3 photos) or by you, and approved in the Faces tab.')}</span>
              </span>
              <Select value={s.faceAction ?? 'FLAG'} onValueChange={(v) => set({ faceAction: v as FaceAction })} disabled={!canEdit}>
                <SelectTrigger className="w-48" aria-label={t("If the face doesn't match")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FLAG">{t('Allow, and warn me')}</SelectItem>
                  <SelectItem value="BLOCK">{t("Don't allow")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      ))}
      {atButtons && !usesButtons && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/50 bg-warning-soft p-3 text-sm text-warning-fg">
          <span className="min-w-0 flex-1">{t('Fingerprint and face check happen when staff press Check In, but your staff have no Check In button yet.')}</span>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={onButtons}>
              {t('Turn on Check In buttons')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** The rotating Check In QR code for a screen or tablet at the office (keep this window open there). */
export function QrScreen({ branches, onClose }: { branches: Opt; onClose: () => void }) {
  const { t } = useTranslation();
  const [branchId, setBranchId] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ['attendance-qr', branchId],
    queryFn: ({ signal }) => api.get<{ svg: string; expiresAt: string; branch: string | null; refreshMs: number }>('/attendance/qr', branchId ? { branchId } : undefined, signal),
    refetchInterval: (query) => query.state.data?.refreshMs ?? 10_000,
    refetchIntervalInBackground: true,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Check In QR code')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={branchId || '__any__'} onValueChange={(v) => setBranchId(v === '__any__' ? '' : v)}>
              <SelectTrigger className="w-56" aria-label={t('Branch')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__any__">{t('Any branch')}</SelectItem>
                {branches.options.map((b) => (
                  <SelectItem key={b.value} value={b.value}>
                    {b.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => void box.current?.requestFullscreen?.()}>
              <ExpandIcon /> {t('Full screen')}
            </Button>
          </div>
          <div ref={box} className="flex flex-col items-center justify-center gap-3 rounded-md bg-white p-6 text-center text-black">
            {q.data ? <div className="w-full max-w-sm [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: q.data.svg }} /> : <Skeleton className="aspect-square w-full max-w-sm" />}
            <div className="text-lg font-semibold">{t('Scan with VeeTrax Tracker to check in')}</div>
            <div className="text-sm">{q.data?.branch ?? t('Any branch')} · {t('changes every 30 seconds')}</div>
          </div>
          {q.isError && <p className="text-sm text-destructive">{errorMessage(q.error)}</p>}
          <p className="text-xs text-muted-foreground">{t('Keep this window open on a screen or tablet at the office entrance. A photo of the code stops working within 2 minutes.')}</p>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

const VIA: Record<PunchVia, string> = { GPS: 'GPS', WIFI: 'Office Wi-Fi', QR: 'QR code', OFFSITE: 'Away from site', FIELD: 'Field', WFH: 'Work from home', TOUR: 'On tour' };

function PunchPhoto({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['punch-photo', id], queryFn: async () => URL.createObjectURL(await fetchBlob(`/attendance/punches/${id}/photo`)), staleTime: Infinity });
  return q.data ? <img src={q.data} alt={t('Face at the press')} className="size-14 rounded object-cover" /> : <Skeleton className="size-14" />;
}

/** The day's Check In / Out presses: how each was accepted, the face result, off-site ones to approve. */
export function PunchList({ r, canEdit, onDone }: { r: AttendanceRowDto; canEdit: boolean; onDone: (row: AttendanceRowDto) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post<AttendanceRowDto>(`/attendance/punches/${v.id}/decision`, { approve: v.approve }),
    onSuccess: (row) => {
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
      onDone(row);
      toast.success(t('Saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!r.punches?.length) return null;
  const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-medium">{t('Check In / Check Out')}</h3>
      <ul className="divide-y rounded-md border text-sm">
        {r.punches.map((p, i) => (
          <li key={p.id ?? i} className="flex flex-wrap items-center gap-2 p-2">
            {p.id && p.hasPhoto && <PunchPhoto id={p.id} />}
            <span className="min-w-0 flex-1">
              <span className="font-medium">{p.kind === 'IN' ? t('Check In') : t('Check Out')}</span> <span className="tabular-nums">{when(p.at)}</span>
              {p.site && <span className="text-muted-foreground"> · {p.site}</span>}
              <span className="mt-0.5 flex flex-wrap gap-1">
                {p.via && <Badge variant="muted">{t(VIA[p.via])}</Badge>}
                {p.faceOk === true && <Badge variant="success">{t('Face matched')}</Badge>}
                {p.faceOk === false && <Badge variant="destructive">{p.faceScore == null ? t('No face check') : t('Face did not match')}</Badge>}
                {p.offsite === 'PENDING' && <Badge variant="warning">{t('Waiting for approval')}</Badge>}
                {p.offsite === 'APPROVED' && <Badge variant="success">{t('Approved')}</Badge>}
                {p.offsite === 'REJECTED' && <Badge variant="destructive">{t('Rejected: not counted')}</Badge>}
              </span>
              {p.note && <span className="mt-0.5 block text-xs text-muted-foreground">{t('Reason')}: {p.note}</span>}
            </span>
            {canEdit && p.id && p.offsite === 'PENDING' && (
              <span className="flex gap-1">
                <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: p.id!, approve: true })}>
                  <CheckIcon /> {t('Approve')}
                </Button>
                <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ id: p.id!, approve: false })}>
                  <XIcon /> {t('Reject')}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface FaceProfileDto {
  id: string;
  objectId: string;
  name: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REPLACED';
  source: 'SELF' | 'ADMIN';
  createdAt: string;
  decidedAt: string | null;
  note: string | null;
}

function FacePhoto({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['face-photo', id], queryFn: async () => URL.createObjectURL(await fetchBlob(`/attendance/faces/${id}/photo`)), staleTime: Infinity });
  return q.data ? <img src={q.data} alt={t('Registered face')} className="size-20 rounded-md object-cover" /> : <Skeleton className="size-20" />;
}

const FACE_STATUS: Record<FaceProfileDto['status'], { label: string; variant: 'warning' | 'success' | 'destructive' | 'muted' }> = {
  PENDING: { label: 'Waiting for approval', variant: 'warning' },
  APPROVED: { label: 'Approved', variant: 'success' },
  REJECTED: { label: 'Rejected', variant: 'destructive' },
  REPLACED: { label: 'Replaced', variant: 'muted' },
};

/** Faces tab: registrations to approve, approved faces, register a face for a person, delete a person's face data. */
export function FacesTab({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'PENDING' | 'ALL'>('PENDING');
  const [enrolFor, setEnrolFor] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const staff = useEntityOptions<{ id: string; name: string }>('/objects', named, { params: { type: 'PERSON' } });
  const q = useQuery({ queryKey: ['attendance-faces', status], queryFn: ({ signal }) => api.get<FaceProfileDto[]>('/attendance/faces', { status }, signal) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['attendance-faces'] });
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post(`/attendance/faces/${v.id}/decision`, { approve: v.approve }),
    onSuccess: () => {
      refresh();
      toast.success(t('Saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (objectId: string) => api.delete(`/attendance/faces/person/${objectId}`),
    onSuccess: () => {
      refresh();
      toast.success(t('Face data deleted'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const enrol = useMutation({
    mutationFn: (list: File[]) => {
      const form = new FormData();
      for (const f of list) form.append('photos', f);
      return api.upload(`/attendance/faces/person/${enrolFor}`, form);
    },
    onSuccess: () => {
      refresh();
      setEnrolFor('');
      toast.success(t('Face registered'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  useEffect(() => {
    if (files.current) files.current.value = '';
  }, [enrol.isSuccess]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus(v as 'PENDING' | 'ALL')}>
          <SelectTrigger className="w-48" aria-label={t('Show')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDING">{t('Waiting for approval')}</SelectItem>
            <SelectItem value="ALL">{t('All faces')}</SelectItem>
          </SelectContent>
        </Select>
        {canEdit && (
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Select value={enrolFor || '__none__'} onValueChange={(v) => setEnrolFor(v === '__none__' ? '' : v)}>
              <SelectTrigger className="w-56" aria-label={t('Register a face for')}>
                <SelectValue placeholder={t('Register a face for…')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t('Register a face for…')}</SelectItem>
                {staff.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <input ref={files} type="file" accept="image/jpeg,image/png" multiple hidden onChange={(e) => e.target.files?.length && enrol.mutate([...e.target.files].slice(0, 5))} />
            <Button size="sm" variant="outline" disabled={!enrolFor || enrol.isPending} onClick={() => files.current?.click()}>
              <UploadIcon /> {t('Upload 3 photos')}
            </Button>
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('Photos: the face straight, then turned a little left and a little right, one person only, good light. A face you register here counts at once.')}</p>
      {q.isLoading ? (
        <Skeleton className="h-32" />
      ) : !q.data?.length ? (
        <EmptyState icon={ScanFaceIcon} title={status === 'PENDING' ? t('No faces waiting for approval') : t('No faces registered yet')} description={t('Staff register their face in the Tracker app when the company uses face match.')} />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {q.data.map((f) => (
            <li key={f.id} className="flex gap-3 rounded-md border p-3">
              <FacePhoto id={f.id} />
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <div className="truncate font-medium">{f.name}</div>
                <Badge variant={FACE_STATUS[f.status].variant}>{t(FACE_STATUS[f.status].label)}</Badge>
                <div className="text-xs text-muted-foreground">
                  {f.source === 'ADMIN' ? t('Registered by admin') : t('From the Tracker')} · {new Date(f.createdAt).toLocaleDateString()}
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {f.status === 'PENDING' && (
                      <>
                        <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: f.id, approve: true })}>
                          <CheckIcon /> {t('Approve')}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ id: f.id, approve: false })}>
                          <XIcon /> {t('Retake')}
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => window.confirm(t('Delete all face data of {{name}}?', { name: f.name })) && remove.mutate(f.objectId)}>
                      <Trash2Icon /> {t('Delete')}
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
