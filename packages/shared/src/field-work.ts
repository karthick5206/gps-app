/**
 * Field work add-ons for Tracker app phones (company add-ons, Platform → Companies → Edit):
 * - visitLog: every stop of VISIT_MIN_SEC or more becomes a visit the employee can mark (met / not available / order).
 * - travelClaim: a travel allowance report — km travelled per day × rate per km, personal outings left out.
 * - safeCheckin: "I'm safe" / "Reached home" buttons on personal / family phones (an INFO alert to the account).
 */

/** A stop at least this long is a visit. */
export const VISIT_MIN_SEC = 10 * 60;

export const VISIT_OUTCOMES = ['MET', 'NOT_AVAILABLE', 'ORDER', 'OTHER'] as const;
export type VisitOutcome = (typeof VISIT_OUTCOMES)[number];
export const VISIT_OUTCOME_LABELS: Record<VisitOutcome, string> = {
  MET: 'Met',
  NOT_AVAILABLE: 'Not available',
  ORDER: 'Order taken',
  OTHER: 'Other',
};

/** One visit on the phone (GET /tracker/v1/visits). */
export interface PhoneVisitDto {
  /** The stop's start (ISO); with the person it identifies the visit. */
  startTime: string;
  endTime: string;
  durationMin: number;
  address: string | null;
  lat: number;
  lng: number;
  outcome: VisitOutcome | null;
  note: string | null;
}

export interface PhoneVisitsDto {
  /** The company has the visit log add-on. */
  enabled: boolean;
  /** YYYY-MM-DD (company time zone). */
  day: string;
  visits: PhoneVisitDto[];
}

/** VISIT_LOG report: one row per visit. */
export interface VisitLogReportRow {
  objectId: string; objectName: string; plateNumber: string | null; branchName: string | null;
  startTime: string; endTime: string; durationSec: number;
  lat: number; lng: number; address: string | null;
  outcome: VisitOutcome | null; note: string | null;
}

/** TRAVEL_CLAIM report: one row per person per day. */
export interface TravelClaimReportRow {
  objectId: string; objectName: string; plateNumber: string | null; branchName: string | null;
  day: string;
  /** All trips of the day. */
  distanceKm: number;
  /** Trips that started during an outing marked personal. */
  personalKm: number;
  claimKm: number;
  ratePerKm: number;
  amount: number;
  trips: number;
}

export const SAFE_CHECKIN_KINDS = ['SAFE', 'HOME'] as const;
export type SafeCheckinKind = (typeof SAFE_CHECKIN_KINDS)[number];
export const SAFE_CHECKIN_TEXT: Record<SafeCheckinKind, string> = {
  SAFE: 'is safe',
  HOME: 'reached home',
};
