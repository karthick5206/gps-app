import { Platform } from 'react-native';
import { hi } from './strings-hi';
import { IOS_OVERRIDES } from './strings-ios';
import { ta } from './strings-ta';

/** All user-facing text. English here is the source; strings-hi.ts and strings-ta.ts have the same keys. */
const en = {
  appName: 'VeeTrax Tracker',

  // Activation
  activateTitle: 'Activate this phone',
  activateIntro: 'Enter this phone\'s mobile number and your e-mail. We send a 6-digit code to the phone.',
  steps: ['Enter your mobile number and e-mail', 'Type the 6-digit code from the SMS', 'Tracking runs in the background until you stop it', 'See your location and history in the VeeTrax app'],
  mobileLabel: 'Mobile number',
  emailLabel: 'E-mail (required)',
  emailRequired: 'Enter your e-mail address.',
  emailHint: 'Individual / family: the phone is added to the VeeTrax account of this e-mail (a new one is created if needed). Company phones stay in the company account; the e-mail is kept as your contact.',
  demoAccount: 'Demo account',
  demoHintOff: 'Want to try VeeTrax? Turn on to activate with a demo login.',
  demoHintOn: 'Demo mode: sample data only. Turn off for your real account.',
  emailPlaceholder: 'you@example.com',
  emailLabelRegistered: 'E-mail',
  emailRegisteredHint: 'This number is already registered. Keep the details or change them.',
  emailKeep: (masked: string) => `Registered with ${masked}. Leave empty to keep it, or type a new e-mail.`,
  emailInvalid: 'Enter a valid e-mail address.',
  nameLabel: 'Your name (optional)',
  namePlaceholder: 'e.g. Ravi',
  mobilePlaceholder: '98765 43210',
  mobileInvalid: 'Enter a 10-digit mobile number.',
  sendCode: 'Send code',
  codeLabel: '6-digit code',
  codeSentSms: (mobile: string) => `We sent a code by SMS to +${mobile}. It is valid for 10 minutes.`,
  codeSentEmail: (to: string[]) => `We e-mailed the code to ${to.join(", ")}. Ask them for it; it is valid for 10 minutes.`,
  codeNoSms: (mobile: string) =>
    `SMS is not available. Ask your administrator to read the code from the Devices page in VeeTrax (number +${mobile}).`,
  codeHelp: "If the SMS doesn't arrive, your administrator can read the code from the Devices page in VeeTrax.",
  codeInvalid: 'Enter the 6-digit code.',
  verify: 'Activate',
  changeNumber: 'Change number',
  resendCode: 'Send the code again',
  networkError: 'Could not reach the server. Check your internet connection and try again.',

  // Sign-out reasons
  reasonRevoked: 'Tracking moved to another phone with the same number.',
  reasonInvalid: 'Please activate again.',
  reasonInactive: 'Tracking switched off by your administrator.',
  reasonSignedOut: 'This phone was deactivated.',

  // Account details and the VeeTrax app
  mobile: 'Mobile',
  email: 'E-mail',
  accountType: 'Account',
  accountTypes: { BUSINESS: 'Company', INDIVIDUAL: 'Individual', FAMILY: 'Family' } as Record<string, string>,
  freeTrialUntil: 'Free tracking until',
  licenceUntil: 'Licence until',
  trialEnded: 'Free trial ended: buy a licence in the VeeTrax app to see this phone\'s location.',
  viewInAppTitle: 'See your tracking in the VeeTrax app',
  viewInAppBody: (email: string | null, mobile: string) =>
    `Sign in to the VeeTrax app or app.veetrax.com with ${email ? `${email} or ` : ''}an OTP on ${mobile} to see this phone's location, history and alerts.`,
  openVeetrax: 'Open VeeTrax',
  privacyPolicy: 'Privacy policy',
  deleteAccount: 'Delete account and data',
  version: 'Version',
  languageTitle: 'Language',

  // Home
  trackingOn: 'Tracking is ON',
  trackingOff: 'Tracking is OFF',
  startTracking: 'Start tracking',
  stopTracking: 'Stop tracking',
  statusOff: 'Your location is not being shared.',
  statusSent: (when: string) => `Location sent ${when}`,
  statusWaiting: 'Waiting for the first location…',
  statusStuck: (n: number) => `Can't reach the server. ${n} point${n === 1 ? '' : 's'} saved, will keep trying.`,
  requiredShort: 'Your company requires tracking on this phone.',
  attentionTitle: 'Needs attention',
  fix: 'Fix',
  permMissingTitle: 'Some permissions are missing',
  permAllowAlways: 'Allow location all the time',
  locationOffShort: 'Location (GPS) is off',
  detailsTitle: 'Details',
  profileTitle: 'Profile',
  menu: 'Menu',
  signOutUnsent: (n: number) => `${n} locations are not uploaded yet and will be lost if they can't be sent now. Connect to the internet first if you can.`,
  attendanceTitle: 'Attendance',
  checkInLabel: 'Check-in',
  nowLabel: 'Right now',
  checkOutLabel: 'Check-out',
  workedOf: (worked: string, total: string) => `${worked} worked of ${total}`,
  notYet: 'Not yet',
  inside: 'Inside',
  outside: 'Outside',
  noSignalShort: 'No signal',
  shiftToday: (from: string, to: string) => `Your shift today: ${from} to ${to}`,
  notCheckedIn: 'Not checked in yet. You check in automatically when you are at your work site during your shift.',
  stateInside: 'You are inside the work site.',
  stateOut: 'You are outside the work site.',
  stateNoSignal: 'No recent location from this phone. Keep tracking on.',
  checkedInAt: (time: string, site: string | null) => `Checked in at ${time}${site ? ` · ${site}` : ''}`,
  outingQuestion: (from: string, to: string | null, site: string | null) => `You left ${site ?? 'the work site'} at ${from}${to ? ` and came back at ${to}` : ''}. Was it for work?`,
  outingOfficial: 'Official duty',
  outingPersonal: 'Personal',
  outingNote: 'Add a note (optional)',
  selfieTitle: 'Check-in selfie',
  selfieBody: 'Your employer asks for a selfie when you check in. It is used only for attendance.',
  selfieButton: 'Take selfie',
  selfieDone: (time: string) => `Selfie taken at ${time}`,
  videoTitle: 'Check-in video',
  videoBody: 'Your employer asks for a 10-second video when you check in. A photo is taken from it. It is used only for attendance.',
  autoVideoBody: 'When the camera opens it records a 10-second video by itself (no sound), and a photo is taken from it. It is used only for attendance.',
  videoButton: 'Record video',
  openCamera: 'Open camera',
  startRecording: 'Start recording',
  stopRecording: 'Stop',
  recording: (s: number) => `Recording · ${s} s`,
  lookAtCamera: 'Look at the camera',
  sending: 'Sending…',
  videoDone: (time: string) => `Video recorded at ${time}`,
  cameraDenied: 'Allow the camera for VeeTrax Tracker in your phone settings to take the selfie.',
  cameraFailed: 'The camera did not start. Close other apps that use the camera and try again.',
  requiredTitle: 'Tracking is required',
  requiredBody: 'Your company requires location tracking on this phone, so it can\'t be switched off here. Please ask your administrator.',
  stopConfirmTitle: 'Stop tracking?',
  stopConfirmBody: 'Your location will no longer be shared with your account or company.',
  lastFix: 'Last location',
  accuracy: 'Accuracy',
  speed: 'Speed',
  waiting: 'Waiting to upload',
  lastUpload: 'Last upload',
  uploadError: 'Upload problem',
  never: 'Never',
  points: (n: number) => `${n} point${n === 1 ? '' : 's'}`,
  trackingFor: 'Tracking for',
  company: 'Company',
  uploadNow: 'Upload now',
  mode: 'GPS mode',
  modeMoving: 'Moving (high accuracy)',
  modeStationary: 'Stopped (battery saver)',
  filtered: 'Flagged (still sent)',
  filteredValue: (dropped: number, mock: number) => `${dropped} inaccurate / jumps${mock ? `, ${mock} fake GPS` : ''}`,
  notRunningTitle: 'Tracking stopped unexpectedly',
  notRunningBody: 'Android or the phone maker stopped the tracking service. Tap Start tracking again, then check the battery and autostart settings.',
  ago: (n: number, unit: 's' | 'min' | 'h') => `${n} ${unit} ago`,

  // SOS
  sos: 'SOS',
  sosHint: 'Press and hold for 3 seconds',
  // Tracker 1.6 redesign (tabs, SOS bar, Today strip, Me)
  sosHoldBar: 'HOLD 3 s FOR SOS',
  sosKeepHolding: 'KEEP HOLDING',
  sosSendingIn: 'Sending SOS in',
  sosLetGo: 'Let go to cancel',
  tabHome: 'Home',
  tabAttendance: 'Attendance',
  tabNotes: 'Notes',
  tabMe: 'Me',
  myAttendance: 'My attendance',
  attendanceTodo: 'Action needed',
  attendanceOff: 'Attendance is not switched on by your company.',

  // Leave / work from home / permission requests
  requestsTitle: 'Leave & requests',
  askLeave: 'Ask for leave',
  askWfh: 'Work from home',
  askPermission: 'Permission',
  leaveLeft: (code: string, n: number) => `${code}: ${n} left`,
  myRequests: 'My requests',
  noRequests: 'No requests yet.',
  requestStatus: { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Not approved', CANCELLED: 'Cancelled' } as Record<'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED', string>,
  requestKind: { LEAVE: 'Leave', WFH: 'Work from home', PERMISSION: 'Permission' } as Record<'LEAVE' | 'WFH' | 'PERMISSION', string>,
  cancelRequestTitle: 'Cancel this request?',
  cancelRequestYes: 'Cancel request',
  keepRequest: 'Keep',
  requestLeaveTitle: 'Ask for leave',
  requestWfhTitle: 'Work from home',
  requestPermissionTitle: 'Ask for permission',
  leaveTypeLabel: 'Leave type',
  fromDate: 'From',
  toDate: 'To',
  dateLabel: 'Date',
  fromTime: 'From',
  toTime: 'To',
  wholeDay: 'Whole day',
  firstHalf: 'First half',
  secondHalf: 'Second half',
  reasonLabel: 'Reason',
  reasonPlaceholder: 'Optional, e.g. fever, family function',
  sendRequest: 'Send request',
  requestSent: 'Sent to your administrator. You get a notification when it is decided.',
  noLimit: 'no limit',
  daysCount: (n: number) => (n === 1 ? '1 day' : `${n} days`),
  onLeaveToday: (name: string) => `On leave today: ${name}`,
  onLeaveHalfToday: (name: string, first: boolean) => `${name}: ${first ? 'first' : 'second'} half of today`,
  wfhToday: 'Working from home today',
  wfhSelfieBody: 'You work from home today. Take your check-in selfie where you work: it starts your day. Keep tracking on during your shift.',
  permissionHint: (max: number, perMonth: number) => `Up to ${max} minutes, ${perMonth} times a month.`,
  backDaysHint: (n: number) => (n ? `You can also ask for up to ${n} days back.` : ''),
  wfhAdvanceHint: 'Ask for work from home in advance (today or later).',
  checkedInShort: 'Checked in',
  workedShort: 'Worked',
  shiftShort: 'Shift',
  attentionMore: (n: number) => (n === 1 ? '1 more thing to fix — see all' : `${n} more things to fix — see all`),
  privacyCompany: 'Your company sees your location while tracking is on. Photos are shared only when you take them.',
  privacyPersonal: 'Only the people you approve in your VeeTrax account can see your location.',
  phoneCheck: 'Phone check',
  phoneCheckSub: 'Location, battery and background settings',
  profileSub: 'Name, photo, licence, privacy',
  openVeetraxSub: 'See your location and history',
  prevMonth: 'Previous month',
  nextMonth: 'Next month',
  weekdaysShort: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
  dayKinds: { present: 'Present', late: 'Late', half: 'Half day', absent: 'Absent', off: 'Day off', leave: 'Leave', none: '' },
  offDutyTitle: 'Off duty',
  visitsTitle: 'Today’s visits',
  visitsNone: 'Stops of 10 minutes or more show here. Tap what happened at each one.',
  visitWhen: (from: string, to: string, min: number) => `${from}–${to} · ${min} min`,
  visitOutcomes: { MET: 'Met', NOT_AVAILABLE: 'Not available', ORDER: 'Order taken', OTHER: 'Other' },
  safeTitle: 'Tell my family',
  safeButton: 'I’m safe',
  homeButton: 'Reached home',
  safeHint: 'Sends a notification with your location to your family in VeeTrax.',
  safeSent: 'Sent to your family.',
  safeFailed: 'Could not send. Check the internet and try again.',
  statusOffDuty: 'Location is not shared outside work hours. SOS still works.',
  sosSending: 'Sending SOS…',
  sosSent: 'SOS sent to your account or company.',
  sosQueued: 'No connection. SOS saved and will be sent as soon as possible.',
  sosNoLocation: 'Could not get your location for SOS. Check that location is on.',
  sosRejected: 'The server did not accept the SOS. Call your administrator.',
  sosStopped: 'This phone is no longer allowed to send locations.',

  // Battery
  batteryTitle: 'Battery optimisation is on',

  // OEM autostart / background settings
  oemTitle: 'Keep tracking running',
  oemBody: (maker: string): string => {
    const m = maker.toLowerCase();
    if (['xiaomi', 'redmi', 'poco'].includes(m))
      return 'Xiaomi / Redmi / POCO: turn ON Autostart for VeeTrax Tracker, then App info → Battery saver → No restrictions. Also lock the app in Recents (long-press its card → lock).';
    if (['oppo', 'realme'].includes(m))
      return 'Oppo / Realme: allow Auto launch (Startup manager) for VeeTrax Tracker, then App info → Battery usage → Allow background activity (and turn off "Optimise battery use").';
    if (['vivo', 'iqoo'].includes(m))
      return 'Vivo / iQOO: allow Autostart / Background startup for VeeTrax Tracker, then Battery → Background power consumption → Allow high background power usage.';
    if (m === 'oneplus')
      return 'OnePlus: App info → Battery usage → Allow background activity, and allow Auto launch. Lock the app in Recents.';
    if (m === 'samsung')
      return 'Samsung: Settings → Battery → Background usage limits → Never sleeping apps → add VeeTrax Tracker. Make sure it is not in Sleeping / Deep sleeping apps.';
    if (['huawei', 'honor'].includes(m))
      return 'Huawei / Honor: Battery → App launch → VeeTrax Tracker → Manage manually, and turn on Auto-launch, Secondary launch and Run in background.';
    return 'Some phones stop background apps to save battery. In the phone settings, allow VeeTrax Tracker to auto-start and to run in the background without battery restrictions.';
  },
  oemButton: 'Open phone settings',
  oemDone: "I've done this",

  // Permissions
  permissionsTitle: 'Permissions',
  permLocation: 'Location',
  permPrecise: 'Precise location',
  permBackground: 'Location all the time',
  permNotifications: 'Notifications',
  permGranted: 'Allowed',
  permDenied: 'Not allowed',
  permLocationOff: 'Location (GPS) is switched off on this phone.',
  openSettings: 'Open app settings',
  permBackgroundHelp: 'Choose "Allow all the time" under Location so tracking works when the app is closed.',

  // Disclosure (shown before the system permission dialogs; Google Play prominent disclosure)
  disclosureTitle: 'Location sharing',
  disclosureBody: [
    'VeeTrax Tracker collects this phone\'s location data to share it with the VeeTrax account this phone is activated for (your company, your family or your own account), even when the app is closed or not in use.',
    'While tracking is ON, your location, speed and battery level are sent to that VeeTrax account, where its users can see them. A notification is always shown while tracking.',
    'You can stop tracking at any time with the Stop button. Location is not collected while tracking is OFF.',
  ],
  disclosureNext: 'On the next screens, choose "While using the app", then "Allow all the time".',
  disclosureAgree: 'I understand, continue',
  disclosureCancel: 'Not now',
  permDeniedForeground: 'Location permission is needed to track this phone.',
  permDeniedBackground:
    'Tracking will run only while the app is open. To track when it is closed, allow location "All the time" in app settings.',

  // Photo notes ("Add photo here")
  photoNotesTitle: 'Photo notes',
  addPhotoHere: 'Add photo here',
  photoNoteHomeBody: 'Take a photo of a bill, a receipt or a place you visited, with a note. It is saved with this phone\'s location.',
  photoNoteTakePhoto: 'Take photo',
  photoNoteAddAnother: 'Add another photo',
  photoNoteMaxPhotos: (n: number) => `Up to ${n} photos per note.`,
  photoNoteRemovePhoto: 'Remove photo',
  photoNoteCategory: 'Category',
  photoNoteCategories: { BILL: 'Bill', RECEIPT: 'Receipt', VISIT: 'Visit', OTHER: 'Other' } as Record<'BILL' | 'RECEIPT' | 'VISIT' | 'OTHER', string>,
  photoNoteAmount: 'Amount (₹, optional)',
  photoNoteAmountInvalid: 'Enter a valid amount.',
  photoNoteNote: 'Note (optional)',
  photoNoteSave: 'Save',
  photoNoteLocating: 'Getting your location…',
  photoNoteLocated: (m: number | null) => (m ? `Location found (± ${m} m)` : 'Location found'),
  photoNoteLocationDenied: 'Allow location to save where the photo was taken.',
  photoNoteLocationUnavailable: 'Could not find your location. Move to an open area and try again.',
  photoNoteRefreshLocation: 'Refresh',
  photoNoteCameraDenied: 'Allow the camera to take the photo.',
  photoNoteUnsupported: 'This photo format is not supported. Take the photo again.',
  photoNoteNeedPhoto: 'Take at least one photo.',
  photoNoteSaved: 'Photo note saved. It is uploaded now, or as soon as there is a connection.',
  photoNoteStoreFailed: 'The photo note could not be stored on this phone. Check the free space and try again.',
  photoNoteOfflineHint: 'Works without internet: the note is kept on this phone and uploaded as soon as there is a connection.',
  photoNoteRecent: 'Recent photo notes',
  photoNoteNone: 'No photo notes yet.',
  photoNoteLoadFailed: 'Could not load your photo notes.',
  photoNoteWaiting: 'Waiting to upload',
  photoNoteWaitingConnection: 'Waiting for a connection to upload',
  photoNoteUploading: 'Uploading…',
  photoNoteFailed: (error: string) => `Not uploaded: ${error}`,
  photoNotePendingCount: (n: number) => (n === 1 ? '1 photo note waiting to upload' : `${n} photo notes waiting to upload`),
  photoNoteRetry: 'Try again',
  photoNoteDelete: 'Delete',
  photoNoteDeleteTitle: 'Delete this photo note?',
  photoNoteDeleteBody: 'The note and its photos are removed.',
  photoNoteDiscardTitle: 'Delete from this phone?',
  photoNoteDiscardBody: 'This note was not uploaded. It and its photos are removed from this phone.',
  photoNoteDeleteFailed: 'Could not delete the photo note.',
  photoNotePhotoMissing: 'A photo of this note is no longer on the phone.',
  notSignedIn: 'This phone is not signed in.',

  // Account
  signOut: 'Sign out / deactivate this phone',
  signOutShort: 'Sign out',
  deactivatePhone: 'Deactivate this phone',
  signOutConfirmTitle: 'Deactivate this phone?',
  signOutConfirmBody: 'Tracking stops and you will need a new code to activate again.',
  // Profile photo
  profilePhoto: 'Profile photo',
  profilePhotoHint: 'Shown on the map to the people who track this phone. Location and camera details are removed from the photo.',
  takePhoto: 'Take photo',
  choosePhoto: 'Choose photo',
  removePhoto: 'Remove photo',
  removePhotoConfirm: 'Remove your profile photo?',
  photoCameraDenied: 'Allow the camera for VeeTrax Tracker in your phone settings to take a photo.',
  cancel: 'Cancel',
  ok: 'OK',

  // Photo feature switches (Features screen)
  featuresTitle: 'Features',
  featuresIntro: 'Photo features of this account. Switching one off only hides it: photos and notes already saved are kept and come back when it is switched on again.',
  featurePersonPhotos: 'Person photos',
  featurePersonPhotosHint: 'The profile photo of the person this phone tracks, shown on the map.',
  featurePhotoNotes: 'Photo notes',
  featurePhotoNotesHint: 'Photos with a note and their place ("Add photo here").',
  featuresAskAdmin: 'Ask your administrator to change these.',
  featuresOwnerOnly: 'Only the account owner can change these.',
  featuresLoadFailed: 'Could not load the features. Check the connection and try again.',
  photoNotesOff: 'Photo notes are switched off for this account.',

  // Messages from the server, which always answers in English: exact text → translation.
  server: {} as Record<string, string>,
};

export type Strings = typeof en;
export type LanguageCode = 'en' | 'hi' | 'ta';

const forPlatform = (code: LanguageCode, base: Strings): Strings => (Platform.OS === 'ios' ? { ...base, ...IOS_OVERRIDES[code] } : base);
const BY_CODE: Record<LanguageCode, Strings> = { en: forPlatform('en', en), hi: forPlatform('hi', hi), ta: forPlatform('ta', ta) };
let current: Strings = BY_CODE.en;

export function setCurrentLanguage(code: LanguageCode): void {
  current = BY_CODE[code];
}

/** The text in the current language: read it while rendering, not once at import. */
export const S = new Proxy(en, { get: (_, key) => current[key as keyof Strings] });

/** A server message in the current language; one we don't know stays in English. */
export const serverText = (message: string): string => current.server[message] ?? message;
