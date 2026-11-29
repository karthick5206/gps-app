import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { trackerHealthIssues, type MobileTrackerStatusDto, type TrackerEventDto, type TrackerEventKind, type TrackerHealth } from '@veetracer/shared';
import { CircleCheckIcon, KeyRoundIcon, MailIcon, ShieldCheckIcon, SmartphoneIcon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/auth-context';
import { api, errorMessage } from '@/lib/api';
import { TrackerAppInfo } from '@/features/family/TrackerAppInfo';
import { Switch } from '@/components/ui/switch';
import { formatDateTime } from '@/lib/format';

/**
 * Devices → edit, for a phone running the VeeTrax Tracker app: which phone tracks now, the pending activation code
 * (read it out when SMS isn't set up) and stopping the phone.
 */
export function MobileTrackerSection({ deviceId }: { deviceId: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const key = ['mobile-tracker', deviceId];
  const q = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<MobileTrackerStatusDto>(`/devices/${deviceId}/mobile-tracker`, undefined, signal),
    // A user may be activating right now: show the code as soon as they ask for it.
    refetchInterval: 10_000,
  });
  const revoke = useMutation({
    mutationFn: () => api.post<MobileTrackerStatusDto>(`/devices/${deviceId}/mobile-tracker/revoke`, {}),
    onSuccess: (d) => {
      queryClient.setQueryData(key, d);
      toast.success(t('Phone stopped. It must be activated again to track.'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setRequired = useMutation({
    mutationFn: (required: boolean) => api.put<MobileTrackerStatusDto>(`/devices/${deviceId}/mobile-tracker/required`, { required }),
    onSuccess: (r) => queryClient.setQueryData(key, r),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = q.data;
  const [email, setEmail] = useState('');
  useEffect(() => setEmail(d?.activationEmail ?? ''), [d?.activationEmail]);
  const saveEmail = useMutation({
    mutationFn: () => api.patch<MobileTrackerStatusDto>(`/devices/${deviceId}/mobile-tracker`, { activationEmail: email.trim() || null }),
    onSuccess: (r) => {
      queryClient.setQueryData(key, r);
      toast.success(r.activationEmail ? t('Activation codes will also be e-mailed to {{email}}.', { email: r.activationEmail }) : t('Extra activation e-mail removed.'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const emailDirty = email.trim() !== (d?.activationEmail ?? '');
  const active = d?.sessions.find((s) => s.active) ?? null;

  return (
    <section className="space-y-3 rounded-lg border p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <SmartphoneIcon className="size-4" /> {t('Tracker app on the phone')}
      </h3>
      {q.isError && <p className="text-sm text-destructive">{errorMessage(q.error)}</p>}
      {d && (
        <>
          <p className="text-sm text-muted-foreground">
            {t('Install VeeTrax Tracker on the phone and activate it with {{mobile}}. Activating on a new phone stops the old one automatically.', { mobile: d.mobile })}
          </p>
          {!active && <TrackerAppInfo />}
          {d.pendingCode && (
            <div className="flex flex-wrap items-center gap-3 rounded-md bg-muted px-3 py-2">
              <KeyRoundIcon className="size-4 text-muted-foreground" />
              <span className="text-sm">{t('Activation code')}</span>
              <span className="font-mono text-lg font-semibold tracking-widest">{d.pendingCode.code}</span>
              <span className="text-xs text-muted-foreground">
                {d.pendingCode.smsSent
                  ? t('Sent by SMS')
                  : d.pendingCode.emailCount > 0
                    ? t('E-mailed to {{n}} address(es)', { n: d.pendingCode.emailCount })
                    : t('Not sent: read this code to the user')}{' '}
                · {t('valid until {{time}}', { time: formatDateTime(d.pendingCode.expiresAt) })}
              </span>
            </div>
          )}
          {can('devices', 'edit') && (
            <div className="space-y-1.5">
              <label htmlFor="activation-email" className="flex items-center gap-1.5 text-sm font-medium">
                <MailIcon className="size-3.5" /> {t('Send activation code to (e-mail)')}
              </label>
              <div className="flex gap-2">
                <Input id="activation-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="employee@example.com" className="flex-1" />
                <Button type="button" variant="outline" size="sm" className="h-9" disabled={!emailDirty || saveEmail.isPending} onClick={() => saveEmail.mutate()}>
                  {t('Save')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('Optional, e.g. the employee who uses this phone. Administrators who can edit this device always get the code too.')}</p>
            </div>
          )}
          {d.canRequireTracking && (
            <div className="space-y-1 rounded-md border p-2.5">
              <label className="flex items-center justify-between gap-3 text-sm font-medium">
                {t('Keep tracking always on')}
                <Switch checked={d.trackingRequired} disabled={setRequired.isPending} onCheckedChange={(v) => setRequired.mutate(v)} />
              </label>
              <p className="text-xs text-muted-foreground">
                {t('For company phones. The person cannot stop tracking in the app, and if it was stopped it comes back on within about 15 minutes. Needs Tracker app 1.3.4 or newer. Tell the person before you turn this on. It cannot override a phone that is switched off, a force stop, removed permissions or an uninstall.')}
              </p>
            </div>
          )}
          {active && <PhoneHealth health={d.health} at={d.healthAt} />}
          {active && <TrackingHistory events={d.events ?? []} />}
          {active ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm">
                <Badge variant="success">{t('Tracking')}</Badge> <span className="font-medium">{active.deviceName ?? t('Phone')}</span>
                <span className="text-muted-foreground">
                  {' '}
                  · {t('activated {{time}}', { time: formatDateTime(active.createdAt) })}
                  {active.lastUsedAt ? ` · ${t('last upload {{time}}', { time: formatDateTime(active.lastUsedAt) })}` : ''}
                  {active.appVersion ? ` · v${active.appVersion}` : ''}
                </span>
              </div>
              {can('devices', 'edit') && (
                <Button type="button" variant="outline" size="sm" disabled={revoke.isPending} onClick={() => window.confirm(t('Stop tracking on this phone? It must be activated again.')) && revoke.mutate()}>
                  {t('Stop this phone')}
                </Button>
              )}
            </div>
          ) : (
            <p className="text-sm">
              <Badge variant="muted">{t('Not activated')}</Badge> {t('No phone is tracking for this number yet.')}
            </p>
          )}
        </>
      )}
    </section>
  );
}

const HISTORY_LABELS: Record<TrackerEventKind, string> = {
  start: 'Tracking started',
  stop: 'Tracking stopped',
  refused: 'Restart refused',
  exit: 'App ended',
  boot: 'Phone restarted',
  upload: 'Uploads recovered',
  discard: 'Points rejected',
  server: 'Server address changed',
  duty: 'Privacy hours (off / on duty)',
};

/** Why tracking stopped and started (Tracker app 1.3.4+): explains a gap in the track. */
function TrackingHistory({ events }: { events: TrackerEventDto[] }) {
  const { t } = useTranslation();
  if (!events.length) return null;
  return (
    <div className="space-y-1 rounded-md border p-2.5">
      <p className="text-sm font-medium">{t('Tracking history')}</p>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
        {events.map((e) => (
          <li key={`${e.at}|${e.kind}`}>
            <span className="text-muted-foreground tabular-nums">{formatDateTime(e.at)}</span> · <span className="font-medium">{t(HISTORY_LABELS[e.kind])}</span>
            {e.why ? <span className="text-muted-foreground"> ({e.why})</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

const EVENT_LABELS: Record<string, string> = {
  start: 'Last start',
  stop: 'Last stop',
  refused: 'Last refused restart',
};

/** Phone settings reported by the Tracker app (1.1.7+): what can stop tracking in the background, and the fix. */
function PhoneHealth({ health, at }: { health: TrackerHealth | null; at: string | null }) {
  const { t } = useTranslation();
  if (!health) {
    return <p className="text-xs text-muted-foreground">{t('Phone health: not reported yet (needs Tracker app 1.1.7 or newer).')}</p>;
  }
  const issues = trackerHealthIssues(health);
  const events = (['start', 'stop', 'refused'] as const).filter((k) => health[k]);
  return (
    <div className="space-y-2 rounded-md border p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
        <span className="flex items-center gap-1.5">
          <ShieldCheckIcon className="size-4" /> {t('Phone health')}
        </span>
        <span className="text-xs font-normal text-muted-foreground">
          {[health.mfr, health.model].filter(Boolean).join(' ')}
          {health.sdk ? ` · Android API ${health.sdk}` : ''}
          {at ? ` · ${t('reported {{time}}', { time: formatDateTime(at) })}` : ''}
        </span>
      </div>
      {issues.length === 0 ? (
        <p className="flex items-center gap-1.5 text-sm text-success-fg">
          <CircleCheckIcon className="size-4" /> {t('All background settings are OK.')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {issues.map((i) => (
            <li key={i.code} className="text-sm">
              <span className={i.severity === 'error' ? 'font-medium text-destructive' : 'font-medium text-warning-fg'}>
                <TriangleAlertIcon className="me-1 inline size-3.5" />
                {t(i.text)}
                {i.code === 'UPLOADS_FAILING' && health.lastError ? `: ${health.lastError}` : ''}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t('Fix')}: {t(i.fix)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {events.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {events.map((k) => `${t(EVENT_LABELS[k])}: ${formatDateTime(new Date(health[k]!.at).toISOString())} (${health[k]!.why})`).join(' · ')}
        </p>
      )}
    </div>
  );
}
