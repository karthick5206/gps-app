/**
 * Dispatcher SOS lane helpers (pure, `node --test`; WP 5.4, doc 07 §4.2 / §6.5, doc 05 §2.10 / §5.5). The lane reads
 * PostgreSQL through `GET /api/transport/incidents?open=1`; the `transport.sos` socket event only makes it refresh
 * sooner. While the socket is down the lane polls every 15 s (pushes during a gap are lost by design); while it is up
 * it still polls every 60 s, so an SOS relayed by another API instance during a Valkey outage is never missed.
 */
import {
  SOS_LIMITS,
  type IncidentListItem,
  type IncidentResolution,
  type IncidentStatus,
  type SosNotifyState,
  type TransportSosSocketPayload,
} from '@veetracer/shared';

export const INCIDENTS_ENDPOINT = '/transport/incidents';
export const INCIDENTS_PATH = '/transport/incidents';
/** Poll while the socket is connected (safety net); while disconnected SOS_LIMITS.lanePollMs (15 s). */
export const LANE_POLL_CONNECTED_MS = 60_000;

export function lanePollMs(socketConnected: boolean): number {
  return socketConnected ? LANE_POLL_CONNECTED_MS : SOS_LIMITS.lanePollMs;
}

/** OPEN first, the longest-waiting on top; then acknowledged, newest first; resolved last. */
export function sortLane<T extends Pick<IncidentListItem, 'status' | 'receivedAt'>>(items: readonly T[]): T[] {
  const rank: Record<IncidentStatus, number> = { OPEN: 0, ACKNOWLEDGED: 1, RESOLVED: 2 };
  return [...items].sort((a, b) => {
    const r = rank[a.status] - rank[b.status];
    if (r) return r;
    const d = Date.parse(a.receivedAt) - Date.parse(b.receivedAt);
    return a.status === 'OPEN' ? d : -d;
  });
}

/**
 * The SOS the top banner shows: the oldest OPEN one. One the caller can act on stays until acknowledged; a view-only
 * one (VeeTrax support, RECEIVE_INCIDENTS partners) can be hidden from the banner — it stays in the lane and the bell,
 * since this caller can never acknowledge it and the banner would otherwise never go away. `support` (VeeTrax Super
 * Admin, who may act on every company's SOS since 2026-12-20 but is not the company's desk): every SOS can be hidden.
 */
export function bannerIncident<T extends Pick<IncidentListItem, 'id' | 'status' | 'receivedAt' | 'canAct'>>(
  items: readonly T[] | undefined,
  hidden: ReadonlySet<string> = new Set(),
  support = false,
): T | null {
  return sortLane((items ?? []).filter((i) => i.status === 'OPEN' && ((i.canAct && !support) || !hidden.has(i.id))))[0] ?? null;
}

/** Hidden view-only banner ids kept only while those SOS are still open (the stored list never grows without bound). */
export function pruneHidden(hidden: ReadonlySet<string>, items: readonly Pick<IncidentListItem, 'id' | 'status'>[]): Set<string> {
  const open = new Set(items.filter((i) => i.status === 'OPEN').map((i) => i.id));
  return new Set([...hidden].filter((id) => open.has(id)));
}

/** "0:42", "12:05", "1:02:09" since `iso` (ticking timer of an SOS card). */
export function elapsed(iso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** An OPEN SOS seen for the first time since the lane loaded (rings the siren once per incident). */
export function newOpenIds(previous: ReadonlySet<string>, items: readonly Pick<IncidentListItem, 'id' | 'status'>[]): string[] {
  return items.filter((i) => i.status === 'OPEN' && !previous.has(i.id)).map((i) => i.id);
}

/**
 * QA B8: the siren is for people who can act. It rings (once per new SOS, then repeating) only for OPEN incidents the
 * caller may acknowledge; view-only staff still get the banner, the toast and the lane, without the siren loop.
 */
export function sirenIds(ids: readonly string[], items: readonly Pick<IncidentListItem, 'id' | 'canAct'>[], support = false): string[] {
  // VeeTrax support can act on every company's SOS but is not the desk on duty: no siren (banner, toast, lane only).
  if (support) return [];
  return ids.filter((id) => items.find((i) => i.id === id)?.canAct === true);
}

/**
 * QA B5: what the assertive live region says, once per change — never the ticking timers. First load: the number of
 * OPEN SOS (if any); afterwards each newly seen OPEN SOS by its raiser label; null = nothing new to announce.
 */
export function sosAnnouncement<T extends Pick<IncidentListItem, 'id' | 'status' | 'raiserLabel'>>(
  previous: ReadonlySet<string> | null,
  items: readonly T[],
): { seen: Set<string>; initialOpen: number | null; fresh: T[] } {
  const seen = new Set(previous ?? []);
  if (previous === null) {
    for (const i of items) seen.add(i.id);
    const open = items.filter((i) => i.status === 'OPEN').length;
    return { seen, initialOpen: open || null, fresh: [] };
  }
  const freshIds = newOpenIds(previous, items);
  for (const id of freshIds) seen.add(id);
  return { seen, initialOpen: null, fresh: items.filter((i) => freshIds.includes(i.id)) };
}

export function actionableOpenCount(items: readonly Pick<IncidentListItem, 'status' | 'canAct'>[] | undefined, support = false): number {
  if (support) return 0;
  return (items ?? []).filter((i) => i.status === 'OPEN' && i.canAct).length;
}

/** Socket payload → should the lane refetch now? Always for a valid payload (details come over REST). */
export function isSosPayload(p: unknown): p is TransportSosSocketPayload {
  const x = p as Partial<TransportSosSocketPayload> | null;
  return !!x && typeof x.incidentId === 'string' && typeof x.status === 'string';
}

/** Honest wording of the dispatcher-notification state (never "delivered"). English keys, translated with t(). */
export const NOTIFY_LABEL: Record<SosNotifyState, string> = {
  QUEUED: 'Notifying dispatchers…',
  SENT_TO_DISPATCH: 'Sent to dispatchers',
  FAILED: 'Notification failed',
};

export const STATUS_LABEL: Record<IncidentStatus, string> = {
  OPEN: 'Open — needs acknowledgement',
  ACKNOWLEDGED: 'Acknowledged',
  RESOLVED: 'Resolved',
};

export const RESOLUTION_LABEL: Record<IncidentResolution, string> = {
  ASSISTED: 'Assisted',
  FALSE_ALARM: 'False alarm',
  TEST: 'Test',
  DUPLICATE: 'Duplicate',
  OTHER: 'Other',
};

export const RAISER_LABEL: Record<IncidentListItem['raiserType'], string> = {
  PASSENGER: 'Passenger',
  DRIVER: 'Driver',
  DISPATCHER: 'Dispatcher',
};

/** Incident history entries (TransportIncidentEvent.kind). */
export const EVENT_LABEL: Record<string, string> = {
  CREATED: 'SOS raised',
  REPEATED: 'SOS pressed again',
  NOTIFY_PUBLISHED: 'Dispatchers notified',
  NOTIFY_DIRECT: 'Dispatchers notified directly (cache down)',
  ACKNOWLEDGED: 'Acknowledged',
  RESOLVED: 'Resolved',
};

/** Client-side note rule (the server enforces the same): required, trimmed, ≤ max. */
export function noteError(note: string, max: number): string | null {
  const n = note.trim();
  if (!n) return 'A note is required: write what was done.';
  if (n.length > max) return 'The note is too long.';
  return null;
}

/** Every English string this feature shows (the i18n test checks hi + ta for each). */
export const SOS_LANE_STRINGS: readonly string[] = [
  ...Object.values(NOTIFY_LABEL),
  ...Object.values(STATUS_LABEL),
  ...Object.values(RESOLUTION_LABEL),
  ...Object.values(RAISER_LABEL),
  ...Object.values(EVENT_LABEL),
  'A note is required: write what was done.',
  'The note is too long.',
];
