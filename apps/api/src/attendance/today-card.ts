import type { AttendanceMode, AttendanceRowDto, CardText, TodayCardDto, TodayCardIcon, TodayCardTone } from '@veetracer/shared';

/**
 * The Tracker's Today card, worded here so text changes need no app release (v1.43). Pure: everything comes in.
 * English is the source; Hindi / Tamil need a fluent review before Play (the app falls back to English).
 */
export interface TodayCardInput {
  row: AttendanceRowDto;
  mode: AttendanceMode;
  /** The last button press today was Check In (and it was not closed automatically). */
  punchedIn: boolean;
  /** Check In / Check Out buttons in use (Office / Field force, or the company switched them on). */
  buttons: boolean;
  /** Shift start / end as epoch ms (end after start, also overnight). */
  shiftStart: number;
  shiftEnd: number;
  now: number;
  tz: string;
}

const T = (en: string, hi?: string, ta?: string): CardText => ({ en, ...(hi ? { hi } : {}), ...(ta ? { ta } : {}) });

/** "1:53 pm" in the company's time zone. */
export function clockIn(iso: string | number, tz: string): string {
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(new Date(iso)).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
}

/** "5 h 45 min" / "45 min" in three languages. */
export function dur(min: number): CardText {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  const en = h ? (r ? `${h} h ${r} min` : `${h} h`) : `${r} min`;
  const hi = h ? (r ? `${h} घंटे ${r} मिनट` : `${h} घंटे`) : `${r} मिनट`;
  const ta = h ? (r ? `${h} மணி ${r} நிமி` : `${h} மணி`) : `${r} நிமி`;
  return { en, hi, ta };
}

/** Joins texts language by language ("A · B"). */
function join(sep: string, ...parts: CardText[]): CardText {
  const pick = (k: 'en' | 'hi' | 'ta') => parts.map((p) => p[k] ?? p.en).join(sep);
  return { en: pick('en'), hi: pick('hi'), ta: pick('ta') };
}

const SPECIAL_SITES: Record<string, CardText> = {
  'Away from the work site': T('Outside the office', 'ऑफ़िस के बाहर', 'அலுவலகத்திற்கு வெளியே'),
  'Work from home': T('Work from home', 'घर से काम', 'வீட்டிலிருந்து வேலை'),
  'On tour': T('On tour', 'टूर पर', 'சுற்றுப்பயணம்'),
  'On duty (field)': T('On field duty', 'फ़ील्ड ड्यूटी', 'களப் பணி'),
  'Check In': T('Check In', 'चेक इन', 'செக் இன்'),
};
const placeText = (site: string | null | undefined): CardText | null => (site ? SPECIAL_SITES[site] ?? T(site) : null);

export function buildTodayCard(x: TodayCardInput): TodayCardDto {
  const { row: r, tz, now } = x;
  const at = (iso: string | number) => clockIn(iso, tz);
  const shiftLen = Math.max(1, (x.shiftEnd - x.shiftStart) / 60_000);
  const startTxt = at(x.shiftStart);
  const endTxt = at(x.shiftEnd);
  const punches = r.punches ?? [];
  // The last press is a Check In outside the office the admin has not answered yet.
  const lastPunch = punches[punches.length - 1];
  const pending = lastPunch?.kind === 'IN' && lastPunch.offsite === 'PENDING' ? lastPunch : null;
  const openOuting = r.outings.find((o) => !o.returnedAt && o.auto !== 'CHECKED_OUT');
  const afterShift = now >= x.shiftEnd;
  const worked = r.workedMin ?? 0;
  // What the employee said counts until an admin decides; time between sites / on permission is never "away".
  const kindOf = (o: AttendanceRowDto['outings'][number]) => (!o.decidedByAdmin && o.employeeKind ? o.employeeKind : o.kind);
  const awayMin = r.outings.filter((o) => !o.auto && kindOf(o) !== 'OFFICIAL').reduce((n, o) => n + o.minutes, 0);
  const pct = (m: number) => Math.max(0, Math.min(100, Math.round((m / shiftLen) * 100)));

  // ---- Events: what happened today, in order (the app shows the last three) ----
  type Ev = TodayCardDto['events'][number];
  const ev: Ev[] = [];
  const push = (iso: string, icon: TodayCardIcon, title: CardText, sub?: CardText | null, tone?: Ev['tone']) => ev.push({ at: iso, time: at(iso), icon, title, sub: sub ?? null, ...(tone ? { tone } : {}) });
  if (punches.length) {
    for (const p of punches) {
      if (p.kind === 'IN') {
        const waiting = p.offsite === 'PENDING';
        const rejected = p.offsite === 'REJECTED';
        push(p.at, 'login', T('Checked in', 'चेक इन किया', 'செக் இன் செய்தீர்கள்'), waiting ? join(' · ', placeText(p.site) ?? T(''), T('waiting for approval', 'मंज़ूरी बाकी', 'அனுமதிக்காக காத்திருக்கிறது')) : rejected ? T('Not approved by your admin', 'एडमिन ने मंज़ूर नहीं किया', 'நிர்வாகி அனுமதிக்கவில்லை') : placeText(p.site), waiting ? 'WAIT' : rejected ? 'AWAY' : undefined);
      } else push(p.at, 'logout', T('Checked out', 'चेक आउट किया', 'செக் அவுட் செய்தீர்கள்'), placeText(p.site && p.site !== 'Away from the work site' ? p.site : null));
    }
  } else if (r.firstIn) {
    push(r.firstIn, 'login', T('Arrived', 'पहुँचे', 'வந்தீர்கள்'), placeText(r.site));
  }
  for (const o of r.outings) {
    if (o.auto === 'CHECKED_OUT') continue;
    const k = kindOf(o);
    const sub = o.auto === 'TRAVEL' ? T('To another site', 'दूसरी साइट पर', 'மற்றொரு இடத்திற்கு') : o.auto === 'PERMISSION' ? T('Permission', 'अनुमति', 'அனுமதி') : k === 'OFFICIAL' ? T('For work', 'काम से', 'வேலைக்காக') : k === 'PERSONAL' ? T('Personal', 'निजी', 'தனிப்பட்டது') : null;
    push(o.leftAt, 'pin', T('Left the office', 'ऑफ़िस से निकले', 'அலுவலகத்திலிருந்து வெளியேறினீர்கள்'), sub, o.auto || k === 'OFFICIAL' ? undefined : 'AWAY');
    if (o.returnedAt) push(o.returnedAt, 'login', T('Came back', 'वापस आए', 'திரும்பி வந்தீர்கள்'), dur(o.minutes));
  }
  if (r.selfieAt && r.videoAt && Math.abs(Date.parse(r.selfieAt) - Date.parse(r.videoAt)) < 120_000) push(r.selfieAt, 'camera', T('Selfie and video sent', 'सेल्फ़ी और वीडियो भेजे', 'செல்ஃபி, வீடியோ அனுப்பப்பட்டது'));
  else {
    if (r.selfieAt) push(r.selfieAt, 'camera', T('Selfie sent', 'सेल्फ़ी भेजी', 'செல்ஃபி அனுப்பப்பட்டது'));
    if (r.videoAt) push(r.videoAt, 'video', T('Video sent', 'वीडियो भेजा', 'வீடியோ அனுப்பப்பட்டது'));
  }
  if (!punches.length && r.lastOut && r.state !== 'INSIDE' && afterShift) push(r.lastOut, 'logout', T('Left for the day', 'दिन का काम ख़त्म', 'இன்றைய வேலை முடிந்தது'));
  ev.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const events = ev.slice(-3);
  const moreEvents = ev.length - events.length;

  // ---- Which situation ----
  const workedBar = worked > 0 ? [{ kind: 'WORKED' as const, pct: pct(worked) }] : [];
  const left = x.shiftEnd - now;
  const progressTag = (): { tag: CardText; tagTone: TodayCardTone } =>
    left > 0 ? { tag: join(' ', dur(left / 60_000), T('left', 'बाकी', 'மீதம்')), tagTone: 'GO' } : { tag: T('Shift over', 'शिफ़्ट ख़त्म', 'ஷிஃப்ட் முடிந்தது'), tagTone: 'OFF' };
  const base = { events, ...(moreEvents > 0 ? { moreEvents } : {}) };
  const workedToday = T('worked today', 'आज काम किया', 'இன்று வேலை செய்தது');
  const card = (o: Omit<TodayCardDto, 'events' | 'moreEvents'>): TodayCardDto => ({ ...o, ...base });

  // Checked in outside the office, the admin has not answered yet (and nothing else counted).
  if (pending) {
    const waitMin = (now - Date.parse(pending.at)) / 60_000;
    return card({
      tone: 'WAIT',
      icon: 'clock',
      title: T('Waiting for your admin', 'एडमिन की मंज़ूरी बाकी', 'நிர்வாகியின் அனுமதிக்காக காத்திருக்கிறது'),
      subtitle: T('Your time counts once they approve', 'मंज़ूरी के बाद आपका समय गिना जाएगा', 'அனுமதித்த பிறகு உங்கள் நேரம் கணக்கிடப்படும்'),
      big: dur(waitMin),
      bigLabel: T('waiting for approval', 'मंज़ूरी का इंतज़ार', 'அனுமதிக்காக காத்திருப்பு'),
      tag: T('Not counted yet', 'अभी गिना नहीं', 'இன்னும் கணக்கிடவில்லை'),
      tagTone: 'WAIT',
      bar: [{ kind: 'WAITING', pct: pct(waitMin) }],
    });
  }

  // Not at work yet today.
  if (!r.firstIn) {
    const before = now < x.shiftStart;
    const sub = before
      ? join(' · ', T(`Your shift starts at ${startTxt}`, `आपकी शिफ़्ट ${startTxt} बजे शुरू होगी`, `உங்கள் ஷிஃப்ட் ${startTxt} மணிக்கு தொடங்கும்`), join(' ', T('in', 'बाकी', 'இன்னும்'), dur((x.shiftStart - now) / 60_000)))
      : afterShift
        ? T(`Your shift was ${startTxt} – ${endTxt}`, `आपकी शिफ़्ट ${startTxt} – ${endTxt} थी`, `உங்கள் ஷிஃப்ட் ${startTxt} – ${endTxt}`)
        : T(`Your shift started at ${startTxt}`, `आपकी शिफ़्ट ${startTxt} बजे शुरू हुई`, `உங்கள் ஷிஃப்ட் ${startTxt} மணிக்கு தொடங்கியது`);
    if (r.wfh)
      return card({ tone: 'HOME', icon: 'home', title: T('Work from home today', 'आज घर से काम', 'இன்று வீட்டிலிருந்து வேலை'), subtitle: T('Take your start selfie to begin', 'शुरू करने के लिए सेल्फ़ी लें', 'தொடங்க செல்ஃபி எடுக்கவும்'), big: dur(0), bigLabel: workedToday, tag: T(`Starts ${startTxt}`, `${startTxt} से`, `${startTxt} முதல்`), tagTone: 'HOME', bar: [] });
    if (r.tour)
      return card({ tone: 'FIELD', icon: 'car', title: T('On tour today', 'आज टूर पर', 'இன்று சுற்றுப்பயணத்தில்'), subtitle: T('Your whole shift counts', 'पूरी शिफ़्ट गिनी जाएगी', 'முழு ஷிஃப்டும் கணக்கிடப்படும்'), big: dur(worked), bigLabel: workedToday, tag: T('Approved', 'मंज़ूर', 'அனுமதிக்கப்பட்டது'), tagTone: 'FIELD', bar: workedBar });
    return card({
      tone: 'OFF',
      icon: 'clock',
      title: T('Not checked in yet', 'अभी चेक इन नहीं किया', 'இன்னும் செக் இன் செய்யவில்லை'),
      subtitle: sub,
      big: dur(0),
      bigLabel: workedToday,
      tag: before ? T(`Starts ${startTxt}`, `${startTxt} से`, `${startTxt} முதல்`) : null,
      tagTone: 'OFF',
      bar: [],
    });
  }

  // Done for the day: checked out (buttons), or left after the shift end (automatic).
  const done = x.buttons && punches.length ? !x.punchedIn : !!r.lastOut && r.state !== 'INSIDE' && afterShift;
  if (done) {
    const full = worked >= shiftLen - 1;
    const outAt = r.lastOut ?? punches[punches.length - 1]?.at ?? null;
    return card({
      tone: 'OFF',
      icon: 'moon',
      title: T('Done for today', 'आज का काम पूरा', 'இன்றைய வேலை முடிந்தது'),
      subtitle: full ? T('Full day done · see you tomorrow', 'पूरा दिन हो गया · कल मिलते हैं', 'முழு நாள் முடிந்தது · நாளை சந்திப்போம்') : outAt ? T(`You left at ${at(outAt)}`, `आप ${at(outAt)} बजे गए`, `நீங்கள் ${at(outAt)} மணிக்கு சென்றீர்கள்`) : null,
      big: dur(worked),
      bigLabel: workedToday,
      tag: full ? T('Full day', 'पूरा दिन', 'முழு நாள்') : null,
      tagTone: 'OFF',
      bar: workedBar,
    });
  }

  // Away from the work site during the shift (automatic attendance).
  if (r.state === 'OUT' || openOuting) {
    const since = openOuting?.leftAt ?? null;
    return card({
      tone: 'AWAY',
      icon: 'walk',
      title: T('You are away from the office', 'आप ऑफ़िस से बाहर हैं', 'நீங்கள் அலுவலகத்திற்கு வெளியே இருக்கிறீர்கள்'),
      subtitle: since ? T(`Since ${at(since)} · time is paused`, `${at(since)} से · समय रुका है`, `${at(since)} முதல் · நேரம் நிறுத்தப்பட்டுள்ளது`) : T('Time is paused until you are back', 'लौटने तक समय रुका है', 'திரும்பும் வரை நேரம் நிறுத்தப்பட்டுள்ளது'),
      big: dur(worked),
      bigLabel: workedToday,
      tag: since ? join(' ', T('Away', 'बाहर', 'வெளியே'), dur((now - Date.parse(since)) / 60_000)) : null,
      tagTone: 'AWAY',
      bar: [...workedBar, ...(awayMin ? [{ kind: 'AWAY' as const, pct: pct(awayMin) }] : [])],
    });
  }

  // No location from the phone for a while.
  if (r.state === 'NO_SIGNAL')
    return card({ tone: 'WAIT', icon: 'signal', title: T('No location from your phone', 'फ़ोन से लोकेशन नहीं मिल रही', 'உங்கள் போனிலிருந்து இருப்பிடம் வரவில்லை'), subtitle: T('Turn on location and internet', 'लोकेशन और इंटरनेट चालू करें', 'இருப்பிடம், இணையத்தை இயக்கவும்'), big: dur(worked), bigLabel: workedToday, ...progressTag(), bar: workedBar });

  // At work and counting.
  const tag = progressTag();
  const over = afterShift && x.buttons ? T('Shift is over · please check out', 'शिफ़्ट ख़त्म · चेक आउट करें', 'ஷிஃப்ட் முடிந்தது · செக் அவுட் செய்யவும்') : null;
  if (r.wfh) return card({ tone: 'HOME', icon: 'home', title: T('Working from home', 'घर से काम कर रहे हैं', 'வீட்டிலிருந்து வேலை செய்கிறீர்கள்'), subtitle: over ?? T('Your time is counting', 'आपका समय गिना जा रहा है', 'உங்கள் நேரம் கணக்கிடப்படுகிறது'), big: dur(worked), bigLabel: workedToday, ...tag, bar: workedBar });
  if (r.tour || x.mode === 'FIELD' || r.site === 'On duty (field)')
    return card({ tone: 'FIELD', icon: 'car', title: r.tour ? T('On tour today', 'आज टूर पर', 'இன்று சுற்றுப்பயணத்தில்') : T('On field duty', 'फ़ील्ड ड्यूटी पर', 'களப் பணியில்'), subtitle: over ?? T('Your time is counting', 'आपका समय गिना जा रहा है', 'உங்கள் நேரம் கணக்கிடப்படுகிறது'), big: dur(worked), bigLabel: workedToday, ...tag, bar: workedBar });
  const where =
    r.site === 'Away from the work site'
      ? T('Outside the office · approved by your admin', 'ऑफ़िस के बाहर · एडमिन ने मंज़ूर किया', 'அலுவலகத்திற்கு வெளியே · நிர்வாகி அனுமதித்தார்')
      : r.site && !SPECIAL_SITES[r.site]
        ? T(`At ${r.site}`, `${r.site} पर`, `${r.site} இல்`)
        : null;
  return card({
    tone: 'GO',
    icon: 'check',
    title: T('Your time is counting', 'आपका समय गिना जा रहा है', 'உங்கள் நேரம் கணக்கிடப்படுகிறது'),
    subtitle: over ?? where,
    big: dur(worked),
    bigLabel: workedToday,
    ...tag,
    bar: workedBar,
  });
}
