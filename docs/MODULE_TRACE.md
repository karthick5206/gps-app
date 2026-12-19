# VeeTrax module trace

For each module: **screen → web files → API endpoints → service → database tables → background work → tests → known issues**.
Paths are from the repository root. Menu keys and groups come from `packages/shared/src/permissions.ts` (`MENUS`).
Use [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) for coding rules and deploys; this file is the map from a screen to the code and data behind it.

Status of this document (update as batches are added):

| Batch | Menu group | Status |
|---|---|---|
| 1 | Tracking | Done (v1.38.2, 2026-12-15) |
| 2 | Video & safety | To do |
| 3 | Employee transport (ETMS) | To do |
| 4 | Pricing & billing | To do |
| 5 | Drivers & staff, Costs & reports | To do |
| 6 | Masters, Alert management | To do |
| 7 | Purchases & sales, Administration | To do |
| 8 | Platform (Super Admin) | To do |
| 9 | Mobile apps (VeeTrax, VeeTrax Tracker, Ops) | To do |

## How data reaches every Tracking screen

```
tracker ──TCP──▶ gateway (apps/api/src/gateway: gt06, teltonika, jt808, ais140, zhongxun)
        ──Redis stream──▶ processor (apps/api/src/processor: position-processor, position-writer, rules/)
        ──▶ Postgres "Position" (Timescale) + Redis live state + Alert rows
summarizer (apps/api/src/summarizer: segmenter → Trip / Stop / DailySummary, address-filler, outlier-flagger)
notifier  (apps/api/src/notifier: push, SMS, Arattai/WhatsApp, e-mail; retries + ledger)
api       (apps/api/src/*: REST + socket live.gateway.ts) ──▶ web (apps/web) and VeeTrax app (apps/mobile)
```

---

## 1. Tracking

### 1.1 Dashboard (`dashboard`)

| Layer | Where |
|---|---|
| Screen | Tracking → Dashboard (`/dashboard`) |
| Web | `apps/web/src/features/dashboard/`: `DashboardPage.tsx`, `OverviewTab.tsx`, `HealthTabs.tsx`, `FleetHealthPanel.tsx`, `CompareTab.tsx`, `IoCards.tsx`, `GetStartedCard.tsx`, `charts.tsx`, `refresh/` |
| API | `apps/api/src/dashboard/dashboard.controller.ts`: `GET /dashboard/overview`, `GET /dashboard/health`, `GET /dashboard/fleet-health`, `POST /dashboard/compare`, `GET`/`POST /dashboard/remarks`; plus `GET /dashboard/summary` in `live/live.controller.ts` |
| Service | `dashboard/dashboard.service.ts` |
| Tables | `DailySummary`, `TrackedObject`, `Alert`, `Geofence`, `GeofenceVisit`, `IoSensorConfig`, `IoSession`, `ObjectRemark`, `Company`, `User` |
| Background | Figures come from the summarizer's `DailySummary` rows and the processor's alerts / IO sessions; nothing runs inside the dashboard module itself |
| Permissions | `dashboard` view; remarks need `objects` edit |
| Tests | No API spec for the dashboard module (gap); covered indirectly by summarizer `segmenter.spec.ts` |
| Notes | Fleet-health tiles (battery health, idle cost) since v1.33.1. The user lifted the dashboard hands-off rule on 2026-11-28. |

### 1.2 Live Map (`live_map`)

| Layer | Where |
|---|---|
| Screen | Tracking → Live Map (`/live`) |
| Web | `apps/web/src/features/live/`: `LiveMapPage.tsx`, `LivePanel.tsx`, `StatusCards.tsx`, `ObjectDrawer.tsx`, `NearbyPanel.tsx`, `NeedsAttention.tsx`, `CommandsTab.tsx`, `EngineStopDialog.tsx` + `engine-stop-flow.ts`, `DriverControl.tsx`, `day-stats.tsx`, `vehicle-health.tsx`, `filters.ts`, `live-store.ts`, `realtime.ts`, `use-live.ts`; map in `live/map/` (`map-controller.ts`, `map-style.ts`, `BasemapPicker.tsx`, `vehicle-icons.ts`, `marker-motion.ts`, `layers/`) |
| API | `apps/api/src/live/live.controller.ts`: `GET /live`, `GET /live/day-stats`; socket `live/live.gateway.ts` (position and status pushes); commands (engine cut, etc.) in `apps/api/src/commands/` |
| Service | `live/live.service.ts`, `live/live-state.service.ts` (Redis live state), `live/offline-sweeper.service.ts` (marks objects offline), `live/shared-live.ts` (vehicle sharing) |
| Tables | Redis live keys first; Postgres `TrackedObject`, `Trip`, `Stop`, `DailySummary`, `SummaryCursor`, `Session`, `Company` |
| Background | processor writes live state to Redis; offline sweeper; summarizer for today's figures |
| Permissions | `live_map` view; commands need their own permission |
| Tests | `live.gateway.session.spec.ts`, `live.session-revocation.it.spec.ts`; web `attention.test.ts`, `engine-stop-flow.test.ts`, `map/basemap.test.ts`, `map/marker-motion.test.ts`, `map/external-maps-check.test.ts` |
| Notes | "All companies" view for Super Admin. Nearby tab (places + vehicles, on/off switches) v1.37.0–1.37.1. The Satellite basemap stays off until the paid Esri key is set. Shared vehicles are view only (`later-vehicle-sharing`). |

### 1.3 History & Playback (`history`)

| Layer | Where |
|---|---|
| Screen | Tracking → History & Playback (`/history`) |
| Web | `apps/web/src/features/history/`: `HistoryPage.tsx`, `HistoryToolbar.tsx`, `HistorySidePanel.tsx`, `Timeline.tsx`, `PlaybackBar.tsx`, `LiveDataPanel.tsx`, `PointRemoveDialog.tsx`, `ArchiveRestore.tsx`, `playback-core.ts` / `playback-engine.ts`, `history-map.ts`, `time-range.ts`, `compare.ts`, `use-history.ts` |
| API | `apps/api/src/history/history.controller.ts`: `GET /objects/:id/history`, `GET /objects/:id/trips`, `GET /objects/:id/stops`, `GET /geocode/search`, `GET /geocode/reverse`; point removal in `apps/api/src/point-quality/`; archived days in `apps/api/src/history-archive/`; old-platform import in `apps/api/src/history-import/` |
| Service | `history/history.service.ts` (+ `simplify.ts` line thinning) |
| Tables | `"Position"` (Timescale hypertable, raw SQL), `Trip`, `Stop`, `SummaryCursor`, `PointQualitySettings`, `Alert`, `Geofence`, `TrackedObject`, `User` |
| Background | summarizer builds trips / stops / addresses; processor thins parked points (`parked-thinning.ts`); history-archive moves old days out |
| Permissions | `history` view (or `objects` view for the track) |
| Tests | `history/simplify.spec.ts`; web `playback-core.test.ts`, `time-range.test.ts`, `compare.test.ts` |
| Notes | GPS week rollover / reset clocks corrected (`later-gps-week-rollover`). Road-snapped import since v1.23.0; no fake speed across gaps (v1.23.1). |

### 1.4 Alerts (`alerts`)

| Layer | Where |
|---|---|
| Screen | Tracking → Alerts (`/alerts`) and the bell in the top bar |
| Web | `apps/web/src/features/alerts/`: `AlertsPage.tsx`, `AlertBell.tsx`, `AlertDetailSheet.tsx`, `MiniMap.tsx`, `alert-center.ts`, `read-state.ts`, `desktop-notify.ts`, `sound.ts`, `voice.ts`, `severity.ts`; settings screens in `features/alerting/` |
| API | `apps/api/src/alerts/alerts.controllers.ts`: `alerts` (`GET /alerts`, `/unread-count`, `/read-all`, `/ack-all`, `/:id`, `/:id/notifications`, `/:id/read`, `/:id/ack`), `alert-types`, `alert-settings` (effective, conflicts, history, copy, bulk-enable), `recipient-lists` (resolve, test), `alert-snoozes`, `alert-packs` (apply) |
| Service | `alerts/alerts/alerts.service.ts`, `alert-sync.service.ts`, `settings/alert-settings.service.ts`, `alert-targets.service.ts` (publishes `vt:rules:invalidate`), `notify-queue.service.ts`, `offline-alerts.service.ts`; rules in `alerts/logic/` (settings resolution, time windows, geofence geometry, recipients, read state) |
| Tables | `Alert`, `AlertRead`, `AlertSetting`, `AlertSnooze`, `AlertPack`, `RecipientList`, `NotificationLog`, `ParkingSchedule`, `Geofence`, `Position`, `TrackedObject`, `DeviceAssignment`, `DriverAssignment`, `VehicleGroup(Member)`, `Branch`, `Role`, `User`, `AuditLog` |
| Background | processor `rules/rules-engine.ts` + `rules/evaluate.ts` raise alerts (incl. IO alerts `io-alerts`); notifier delivers them (push, SMS, Arattai, e-mail; retries, sweeper) |
| Permissions | `alerts` view/edit; settings under `alert_settings` |
| Tests | `alerts/logic/*.spec.ts` (5), processor `rules/evaluate.spec.ts`, `io-alerts.spec.ts`; notifier specs; web `read-state.test.ts`, `mini-map-options.test.ts` |
| Notes | SOS from ID cards without GPS raises `alarm: sos` with `noGpsFix` and LOCATE (v1.24.1 / v1.30.1). A code a decoder can't name arrives as `alarm_<code>` and becomes UNKNOWN_ALARM ("Unrecognised device alarm") on purpose, so a new model's SOS is never dropped; name the code in the protocol's table (GT06: `GT06_ALARMS` in `gateway/gt06/codec.ts`) and in `NORMALIZED_ALARMS` (`gateway/attributes.ts`). Concox 0xFE / 0xFF = ACC on / off, named `accOn` / `accOff`, no alert (Dec 2026: TN 14 AE 6130 sent ~150 of them). |

### 1.5 Parking mode (`parking_mode`)

| Layer | Where |
|---|---|
| Screen | Tracking → Parking mode (`/parking-mode`) |
| Web | `apps/web/src/features/parking/ParkingModePage.tsx` |
| API | `apps/api/src/parking/parking.controller.ts`: `GET /parking-mode`, `PUT /parking-mode` |
| Service | `parking/parking.service.ts` |
| Tables | `ParkingSchedule`, `TrackedObject`, `User` |
| Background | processor `rules/evaluate.ts` raises the breach alert; alert delivery as in 1.4 |
| Permissions | `parking_mode` view/edit |
| Tests | processor `rules/parking.spec.ts`; no API spec for the module (gap) |
| Notes | Rule (v1.37.3): breach only on ignition on or real speed — never on distance from the parked spot (`parking-mode-must-not-move`). |

### 1.6 Planned trips (`plannedTrips`) and Routes (`routes`)

| Layer | Where |
|---|---|
| Screen | Tracking → Planned trips (`/planned-trips`, detail page); Masters → Routes |
| Web | `apps/web/src/features/planned-trips/`: `PlannedTripsPage.tsx`, `PlannedTripDetailPage.tsx`, `TripDialogs.tsx`, `trip-ui.tsx`, `trip-map.ts`, `trip-format.ts`, `use-planned-trips.ts`; routes in `features/routes/` |
| API | `apps/api/src/planned-trips/planned-trips.controller.ts`: `GET /planned-trips`, `GET /:id`, `GET /:id/history`, `POST`, `PATCH /:id`, `POST /:id/cancel`, `/:id/start`, `/:id/complete`; `routes.controller.ts`: list, `preview-path`, get, history, create, `:id/copy`, update, delete, `:id/schedules` CRUD |
| Service | `planned-trips.service.ts`, `routes.service.ts`, `planned-trip-job.service.ts` (creates trips from route schedules), `schedule-occurrences.ts`, `route-stops.ts`, `snapshot.ts`, `trip-rules.ts`, `trip-locks.ts`; live tracking engine in `planned-trips/tracker/` (`tracker-engine.ts`, `evaluate.ts`) |
| Tables | `PlannedTrip`, `PlannedTripStop`, `PlannedTripEvent`, `Route`, `RouteStop`, `RouteSchedule`, `TrackedObject`, `Driver`, `Branch`, `Alert` |
| Background | schedule job creates trips; processor-side tracker engine follows each trip (stop arrival, ETA, delay, deviation) using a cache refreshed by `vt:rules:invalidate` (reason `planned-trips`) |
| Permissions | `plannedTrips`, `routes` |
| Tests | 8 specs: `managed-by-etms.spec.ts`, `planned-trip-job.spec.ts`, `route-stops.spec.ts`, `schedule-occurrences.spec.ts`, `snapshot.spec.ts`, `trip-rules.spec.ts`, `tracker/evaluate.spec.ts`, `tracker/tracker-engine.spec.ts`; web `trip-format.test.ts`, `trip-map.test.ts` |
| Notes | Employee-transport trips are PlannedTrips with origin ETMS (`managed-by-etms`): edit them in Daily transport, not here. A script that changes trips outside the API must publish the invalidation (see `C:\Build\Scripts\linux\etms-trip-cache-refresh.js`). Route deviation alerts are a parked idea (`later-route-deviation`). |
