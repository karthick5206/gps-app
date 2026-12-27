import { router } from 'expo-router';
import { uploadForm } from '@/lib/api';

/**
 * Check In helpers: the QR scan and face check screens hand their result back to the Today card through a one-shot
 * channel (the card opens the screen and waits; leaving the screen without a result gives null).
 */
const waiting = new Map<string, (v: string | null) => void>();

export function openAndWait(key: 'qr' | 'face', open: () => void): Promise<string | null> {
  waiting.get(key)?.(null);
  return new Promise((resolve) => {
    waiting.set(key, resolve);
    open();
  });
}

export function giveResult(key: 'qr' | 'face', value: string | null): void {
  const r = waiting.get(key);
  waiting.delete(key);
  r?.(value);
}

export const scanQr = () => openAndWait('qr', () => router.push('/checkin-qr'));
export const faceCheck = () => openAndWait('face', () => router.push({ pathname: '/face-check', params: { mode: 'check' } }));
export const faceEnrol = () => router.push({ pathname: '/face-check', params: { mode: 'enrol' } });

export interface FaceCheckResult {
  ok: boolean;
  score: number | null;
  live: boolean;
  ticket: string | null;
  message: string | null;
  status: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
}

const photoForm = (uris: string[], consent = false) => {
  const form = new FormData();
  if (consent) form.append('consent', 'yes');
  uris.forEach((uri, i) => form.append('photos', { uri, type: 'image/jpeg', name: `face${i + 1}.jpg` } as unknown as Blob));
  return form;
};

export const faceApi = {
  enrol: (token: string, uris: string[]) => uploadForm<{ status: FaceCheckResult['status'] }>('/face/enrol', photoForm(uris, true), token),
  check: (token: string, uris: string[]) => uploadForm<FaceCheckResult>('/face/check', photoForm(uris), token),
};

/** English only until the Hindi / Tamil text gets a fluent review. */
export const CS = {
  scanTitle: 'Scan the Check In QR code',
  scanHint: 'Point the camera at the QR code on the office screen',
  scanQr: 'Scan QR code',
  sendForApproval: 'Send for approval',
  offsiteTitle: 'Check In away from the work site',
  offsiteHint: 'Your admin approves it before it counts. Why are you checking in here?',
  offsitePlaceholder: 'Reason (for example: client visit at …)',
  send: 'Send',
  cancel: 'Cancel',
  offsiteWaiting: 'Your Check In away from the work site waits for your admin',
  faceTitle: 'Face check',
  faceMatched: 'Face matched',
  myFace: 'Face check',
  myFaceStatus: 'Your face',
  faceStatusText: { NONE: 'Not registered', PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Retake asked by your admin' } as Record<string, string>,
  faceRegisterAgain: 'Register again',
  faceProfileHint: 'Your company checks your face at Check In. Register again after a big change in your look (beard, glasses).',
  faceNotMatched: 'Face not matched',
  faceMatchedSub: 'Checking you in…',
  consentTitle: 'Before you register your face',
  consentPoints: [
    'Your company uses face check to confirm it is really you at Check In.',
    'We take 3 photos now and 2 quick photos at each Check In.',
    'Your face is turned into a code on VeeTrax servers. It is not used for ads and not shared with anyone else.',
    'Your company admin sees your registered photo and your Check In photos.',
    'Your face data is deleted when you leave the company or when you ask your admin to remove it.',
  ],
  consentAgree: 'I agree, continue',
  consentLater: 'Not now',
  faceEnrolTitle: 'Register your face',
  faceEnrolSteps: ['Look straight at the camera', 'Turn your head a little to the left', 'Turn your head a little to the right'],
  faceCheckSteps: ['Look straight at the camera', 'Now turn your head a little to one side'],
  faceTake: 'Take photo',
  faceSending: 'Checking…',
  faceEnrolDone: 'Sent to your admin. Face check works once they approve it.',
  faceNeedEnrol: 'Your company checks your face at Check In. Register your face first (3 photos, about 20 seconds).',
  faceRegister: 'Register face',
  facePending: 'Your face registration waits for your admin. Ask them to approve it.',
  faceGood: 'Good light, only you in the photo, no cap or dark glasses.',
  earlyTitle: (t: string) => `You started ${t} before your shift`,
  overtimeTitle: (t: string) => `You worked ${t} after your shift`,
  extraHint: 'It counts once your admin approves it. What was the work?',
  extraPlaceholder: 'What you worked on',
  extraSent: 'Sent to your admin',
};
