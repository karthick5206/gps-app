package com.sasvata.veetrax.trackerengine

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import org.json.JSONObject
import java.util.concurrent.Executor
import kotlin.math.max

/**
 * Process-wide tracking engine. Everything (filter, SQLite queue, HTTP upload, mode switching, SOS) runs on ONE
 * background HandlerThread, so there is no locking and nothing touches the UI thread. Lives independently of
 * the JS runtime: the service, the boot receiver and the watchdog all use it directly.
 *
 * Battery rules:
 *  - Uploads are event-driven: after an accepted fix, coalesced to ≥ 20 s apart while moving and ≥ 60 s while
 *    stationary, plus exponential backoff after failures; the network is used only when the queue is not empty.
 *  - The only repeating timer is the 60 s idle check while the service runs.
 *  - Adaptive GPS: see [Mode].
 */
class Engine private constructor(context: Context) {
  private val appContext: Context = context.applicationContext

  /**
   * MOVING: high-accuracy GPS at config.intervalSec. Switch to STATIONARY after 2 min standing still
   * (speed < 1 m/s within the drift radius), or when no fix arrived for 2 min (the distance filter suppresses
   * updates when we don't move). STATIONARY: balanced power at stoppedIntervalSec with batched delivery; back to
   * MOVING as soon as a fix is > max(30 m, 2 × accuracy) from the anchor or speed > 2 m/s.
   */
  enum class Mode { MOVING, STATIONARY }

  companion object {
    private const val TAG = "VeeTraxTracker"
    private const val STILL_TO_STATIONARY_MS = 2 * 60_000L
    private const val NO_FIX_TO_STATIONARY_MS = 2 * 60_000L
    private const val IDLE_CHECK_MS = 60_000L
    private const val STATIONARY_GPS_PROBE_MS = 3 * 60_000L
    private const val PROBE_TIMEOUT_MS = 15_000L
    private const val UPLOAD_GAP_MOVING_MS = 20_000L
    private const val UPLOAD_GAP_STATIONARY_MS = 60_000L
    private const val MOVE_SPEED_MPS = 2f
    private const val MOVE_MIN_DISTANCE_M = 30f
    private const val SOS_TIMEOUT_MS = 15_000L
    private const val TRIM_EVENT_GAP_MS = 60 * 60_000L
    private const val PING_AFTER_MS = 10 * 60_000L

    @Volatile
    private var instance: Engine? = null

    fun get(context: Context): Engine {
      CrashLog.install(context)
      return instance ?: synchronized(this) { instance ?: Engine(context.applicationContext).also { instance = it } }
    }
  }

  val context: Context = context.applicationContext
  val prefs = Prefs(this.context)
  private val queue = PointQueue(this.context)
  private val filter = JumpFilter(prefs)
  private val uploader = Uploader(this.context, prefs, queue).also { u ->
    u.health = {
      Health.snapshot(context, prefs, TrackerService.isRunning, mode.name.lowercase()).apply {
        put("queue", queue.size())
        if (prefs.lastFixAt > 0) put("lastFixAt", prefs.lastFixAt)
      }
    }
  }

  private val thread = HandlerThread("veetrax-tracker").apply { start() }
  val looper: Looper get() = thread.looper
  private val handler = Handler(thread.looper)
  private val executor = Executor { handler.post(it) }

  /** Set by the service while it runs (written on the main thread, read on ours). */
  @Volatile
  var service: TrackerService? = null

  @Volatile
  var mode = Mode.MOVING
    private set

  private var stillSince: Long? = null
  private var lastRawFixElapsed = 0L
  private var lastProbeElapsed = 0L
  private var lastUploadElapsed = 0L
  private var lastTrimEventElapsed = 0L

  init {
    uploader.onConfig = { cfg -> applyConfig(TrackerConfig.merge(prefs.config, cfg)) }
    uploader.onRequired = { required -> applyRequired(required) }
    uploader.onRevoked = { startRevokedDrain() }
    uploader.onServer = { url -> maybeMoveServer(url) }
    uploader.onAttention = { id, title, text ->
      if (prefs.lastAttentionId != id) {
        prefs.lastAttentionId = id
        Notifications.showAttention(appContext, id, title, text)
      }
    }
    queue.onTrimmed = { dropped ->
      if (elapsed() - lastTrimEventElapsed > TRIM_EVENT_GAP_MS || lastTrimEventElapsed == 0L) {
        lastTrimEventElapsed = elapsed()
        prefs.recordEvent("upload", "queue full: oldest $dropped points dropped")
      }
    }
  }

  private fun elapsed() = SystemClock.elapsedRealtime()

  /** Runs [block] on the engine thread; an exception is logged and kept as lastError, never kills the thread. */
  fun post(block: (Engine) -> Unit) {
    handler.post { guarded { block(this) } }
  }

  private inline fun guarded(block: () -> Unit) {
    try {
      block()
    } catch (e: Exception) {
      Log.e(TAG, "engine error", e)
      prefs.lastError = "Internal error: ${e.message ?: e.javaClass.simpleName}"
    }
  }

  // ---------------------------------------------------------------- service lifecycle (engine thread)

  fun onServiceStarted() {
    mode = Mode.MOVING
    stillSince = null
    lastRawFixElapsed = elapsed()
    filter.reset()
    service?.requestUpdates(mode, prefs.config)
    handler.removeCallbacks(idleCheck)
    handler.postDelayed(idleCheck, IDLE_CHECK_MS)
    requestUpload(force = true)
  }

  fun onServiceStopped() {
    handler.removeCallbacks(idleCheck)
    // Points recorded before Stop are still sent (normal coalescing / backoff).
    requestUpload(force = false)
  }

  /** Re-applies the location request (after a config change or a new start()). */
  fun reconfigure() {
    service?.requestUpdates(mode, prefs.config)
  }

  fun applyConfig(next: TrackerConfig) {
    val prev = prefs.config
    prefs.config = next
    if (prev.intervalSec != next.intervalSec || prev.distanceM != next.distanceM ||
      prev.stoppedIntervalSec != next.stoppedIntervalSec
    ) reconfigure()
  }

  /**
   * The server asks this phone to use another address (ServerMove): switch only when this phone's login works
   * there; else stay and try again after ServerMove.RETRY_MS. Engine thread (called from the uploader).
   */
  private fun maybeMoveServer(offered: String) {
    val now = System.currentTimeMillis()
    val current = prefs.serverUrl
    val target = ServerMove.target(offered, current, prefs.serverMoveTarget, prefs.serverMoveTriedAt, now) ?: return
    val token = prefs.token ?: return
    prefs.serverMoveTarget = target
    prefs.serverMoveTriedAt = now
    if (uploader.loginWorksAt(target, token)) {
      prefs.serverUrl = target
      prefs.recordEvent("server", "moved to ${target.removePrefix("https://")} from ${current.removePrefix("https://")}")
      Log.i(TAG, "server moved: $current -> $target")
    } else {
      prefs.recordEvent("server", "stayed: login not accepted at ${target.removePrefix("https://")}")
      Log.w(TAG, "server move to $target refused (login not accepted there); staying on $current")
    }
  }

  /** The server's answer: when tracking is required and off, it comes back on (not after REVOKED / INACTIVE). */
  private fun applyRequired(required: Boolean) {
    prefs.required = required
    if (!required || prefs.wanted || prefs.token.isNullOrEmpty() || prefs.stopReason != null) return
    prefs.stopWhy = null
    prefs.wanted = true
    WatchdogWorker.schedule(context)
    Starter.ensureRunning(context, "required by the server")
  }

  /** Stops recording, keeps the token until the queue has been delivered (the next empty drain signs out). */
  private fun startRevokedDrain() {
    if (prefs.revokedDraining) return
    prefs.revokedDraining = true
    prefs.required = false
    prefs.stopWhy = "moved to another phone"
    prefs.wanted = false
    Starter.stop(context)
  }

  /**
   * Watchdog: with no points to send the server hears nothing, and "phone off" looks like "no GPS". A short report every
   * so often tells them apart. Blocks this thread for the HTTP call.
   */
  fun ping() {
    val token = prefs.token ?: return
    if (queue.size() > 0 || prefs.revokedDraining) return requestUpload(force = false)
    if (System.currentTimeMillis() - prefs.lastUploadAt < PING_AFTER_MS || System.currentTimeMillis() < prefs.backoffUntil) return
    val o = uploader.send(token, emptyList())
    if (o is Uploader.Outcome.Stop && prefs.token == token) stopFromServer(o)
  }

  /** Sign-out: delivers what can be delivered first. Returns how many points are still waiting. */
  fun uploadNow(): Long {
    runUpload()
    return queue.size()
  }

  /** Watchdog, while tracking is off: asks whether it must be on. Blocks this thread for the HTTP call. */
  fun checkRequired() {
    if (prefs.wanted) return
    val token = prefs.token ?: return
    if (prefs.revokedDraining) return requestUpload(force = false)
    uploader.fetchRequired(token)?.let { applyRequired(it) }
  }

  private val idleCheck = object : Runnable {
    override fun run() {
      if (service == null) return
      guarded {
        if (mode == Mode.MOVING && elapsed() - lastRawFixElapsed > NO_FIX_TO_STATIONARY_MS) setMode(Mode.STATIONARY)
        if (mode == Mode.STATIONARY && elapsed() - lastProbeElapsed >= STATIONARY_GPS_PROBE_MS) probeGps()
        requestUpload(force = false)
      }
      handler.postDelayed(this, IDLE_CHECK_MS)
    }
  }

  /**
   * Parked, the phone only gets Wi-Fi / cell positions, and at night (Doze, MIUI) often none at all, so a drive could
   * go unnoticed for hours (seen: 17 km missed). One short GPS reading every few minutes catches the movement; the fix
   * goes through onLocations like any other, so moving away switches to full tracking at once.
   */
  @SuppressLint("MissingPermission")
  private fun probeGps() {
    lastProbeElapsed = elapsed()
    if (!Starter.hasLocationPermission(context)) return
    val request = CurrentLocationRequest.Builder()
      .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
      .setDurationMillis(PROBE_TIMEOUT_MS)
      .setMaxUpdateAgeMillis(0)
      .build()
    try {
      LocationServices.getFusedLocationProviderClient(context)
        .getCurrentLocation(request, CancellationTokenSource().token)
        .addOnCompleteListener(executor) { task ->
          val loc: Location? = if (task.isSuccessful) task.result else null
          if (loc != null && service != null) onLocations(listOf(loc))
        }
    } catch (_: SecurityException) {
      // permission withdrawn meanwhile: health reports it
    }
  }

  private fun setMode(next: Mode) {
    if (mode == next) return
    mode = next
    stillSince = null
    service?.requestUpdates(mode, prefs.config)
  }

  // ---------------------------------------------------------------- fixes (engine thread: FLP delivers on our Looper)

  fun onLocations(locations: List<Location>) = guarded {
    if (locations.isEmpty()) return@guarded
    val cfg = prefs.config
    // Privacy hours: outside the company's work hours no fix is kept or sent (SOS has its own path and always works).
    // The change is reported at once (the health report says offDuty), so the server raises no "offline" alert, and
    // the GPS drops to the stationary low-power rate until work hours come back.
    val off = cfg.offDuty()
    if (off != prefs.offDuty) {
      prefs.offDuty = off
      prefs.recordEvent("duty", if (off) "off duty (privacy hours)" else "on duty")
      requestUpload(force = true)
    }
    if (off) {
      lastRawFixElapsed = elapsed()
      setMode(Mode.STATIONARY)
      return@guarded
    }
    val battery = Battery.read(context)
    // Every fix goes to the server, which does the real filtering (it sees all phones and the whole track). The
    // phone only labels the ones it doubts; just broken coordinates and duplicates (not newer than the last queued
    // fix) are skipped. Only accepted fixes move the anchor, so mode switching and the jump check stay as before.
    val queued = ArrayList<Point>()
    for (loc in locations.sortedBy { it.time }) {
      lastRawFixElapsed = elapsed()
      val p = Point.from(loc, battery, mode = mode.name.lowercase())
      prefs.recordFix(p.t, p.acc, p.spd)
      updateMode(p, prefs.anchor)
      val label = when (filter.check(p, cfg.stoppedIntervalSec * 1000L, queued.lastOrNull()?.t)) {
        JumpFilter.Verdict.ACCEPT -> {
          prefs.anchor = Anchor(p.t, p.lat, p.lng, p.acc ?: 0f)
          prefs.lastAcceptedAt = p.t
          null
        }
        JumpFilter.Verdict.MOCK -> "mock".also { prefs.bump("mockCount") }
        JumpFilter.Verdict.INACCURATE -> "inaccurate".also { prefs.bump("droppedCount") }
        JumpFilter.Verdict.JUMP -> "jump".also { prefs.bump("droppedCount") }
        JumpFilter.Verdict.STATIONARY_SKIP -> "still"
        JumpFilter.Verdict.INVALID, JumpFilter.Verdict.OLD -> continue
      }
      queued.add(if (label == null) p else p.copy(flt = label))
    }
    if (queued.isNotEmpty()) {
      queue.add(queued)
      // Only once they are on disk: if saving fails, these fixes must not count as queued.
      prefs.lastQueuedT = queued.last().t
      requestUpload(force = false)
    }
  }

  private fun updateMode(p: Point, anchor: Anchor?) {
    if (p.mock) return
    val acc = p.acc ?: 0f
    if (acc > JumpFilter.FALLBACK_ACCURACY_M) return // too vague to say anything about movement
    // A fake indoor speed must not wake full-power GPS: use the speed the position confirms.
    val fast = (JumpFilter.confirmedSpeed(p, anchor) ?: 0f) > MOVE_SPEED_MPS
    val far = anchor != null && JumpFilter.distance(anchor, p) > max(MOVE_MIN_DISTANCE_M, 2f * acc)
    when (mode) {
      Mode.STATIONARY -> if (fast || far) setMode(Mode.MOVING)
      Mode.MOVING -> {
        if (anchor != null && JumpFilter.isStill(p, anchor)) {
          val since = stillSince ?: p.t.also { stillSince = it }
          if (p.t - since >= STILL_TO_STATIONARY_MS) setMode(Mode.STATIONARY)
        } else {
          stillSince = null
        }
      }
    }
  }

  // ---------------------------------------------------------------- upload (engine thread)

  private val uploadRunnable = Runnable { guarded { runUpload() } }

  /**
   * Schedules an upload: at once when [force] (Start, "Upload now", SOS), otherwise no earlier than the
   * coalescing gap after the previous attempt and the backoff time. Does nothing when the queue is empty.
   */
  fun requestUpload(force: Boolean) {
    if (prefs.token.isNullOrEmpty() || (queue.size() == 0L && !prefs.hasPendingEvents() && !prefs.revokedDraining)) return
    handler.removeCallbacks(uploadRunnable)
    if (force) {
      handler.post(uploadRunnable)
      return
    }
    val gap = if (mode == Mode.STATIONARY) UPLOAD_GAP_STATIONARY_MS else UPLOAD_GAP_MOVING_MS
    val byGap = if (lastUploadElapsed == 0L) 0L else lastUploadElapsed + gap - elapsed()
    val byBackoff = prefs.backoffUntil - System.currentTimeMillis()
    handler.postDelayed(uploadRunnable, max(0L, max(byGap, byBackoff)))
  }

  private fun runUpload() {
    lastUploadElapsed = elapsed()
    val used = prefs.token
    when (val o = uploader.drain()) {
      // A 401 for a token that was replaced meanwhile (re-activation) must not sign out the new one.
      is Uploader.Outcome.Stop -> if (prefs.token == used) stopFromServer(o) else Log.i(TAG, "ignored ${o.reason} for a replaced token")
      Uploader.Outcome.Retry -> requestUpload(force = false)
      else -> Unit
    }
  }

  /** 401 REVOKED / INVALID: stop, clear token & queue. 403 INACTIVE: stop, keep the token. */
  private fun stopFromServer(o: Uploader.Outcome.Stop) {
    Log.i(TAG, "server stopped tracking: ${o.reason}")
    prefs.stopWhy = "server answered ${o.reason}"
    prefs.wanted = false
    prefs.stopReason = o.reason
    handler.removeCallbacks(uploadRunnable)
    if (o.clearToken) {
      prefs.token = null
      queue.clear()
      prefs.clearStatus()
      filter.reset()
    }
    WatchdogWorker.cancel(context)
    Starter.stop(context)
  }

  /** Sign-out: stop and forget everything (token, queue, status). */
  fun clearAll() {
    prefs.wanted = false
    handler.removeCallbacks(uploadRunnable)
    WatchdogWorker.cancel(context)
    Starter.stop(context)
    queue.clear()
    filter.reset()
    prefs.clearAll()
    prefs.stopWhy = "signed out"
  }

  // ---------------------------------------------------------------- SOS

  /**
   * SOS: a fresh high-accuracy fix (up to 15 s), else the last known one; queued with sos=true and a time strictly
   * after the last queued point, then sent alone immediately, ignoring the backoff.
   * Result: "sent" | "queued" | "rejected" | "no_location" | "no_token" | "stopped".
   */
  @SuppressLint("MissingPermission")
  fun sendSos(done: (String) -> Unit) = post {
    val token = prefs.token
    if (token.isNullOrEmpty()) {
      done("no_token")
      return@post
    }
    if (!Starter.hasLocationPermission(context)) {
      done("no_location")
      return@post
    }
    val client = LocationServices.getFusedLocationProviderClient(context)
    val request = CurrentLocationRequest.Builder()
      .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
      .setDurationMillis(SOS_TIMEOUT_MS)
      .setMaxUpdateAgeMillis(10_000)
      .build()
    try {
      client.getCurrentLocation(request, CancellationTokenSource().token).addOnCompleteListener(executor) { task ->
        val fresh: Location? = if (task.isSuccessful) task.result else null
        if (fresh != null) {
          guardedSos(token, fresh, done)
        } else {
          try {
            client.lastLocation.addOnCompleteListener(executor) { last ->
              val loc: Location? = if (last.isSuccessful) last.result else null
              if (loc == null) done("no_location") else guardedSos(token, loc, done)
            }
          } catch (_: SecurityException) {
            done("no_location")
          }
        }
      }
    } catch (_: SecurityException) {
      done("no_location")
    }
  }

  private fun guardedSos(token: String, loc: Location, done: (String) -> Unit) {
    try {
      done(finishSos(token, loc))
    } catch (e: Exception) {
      Log.e(TAG, "sos failed", e)
      done("queued")
    }
  }

  private fun finishSos(token: String, loc: Location): String {
    val base = Point.from(loc, Battery.read(context), sos = true)
    val p = base.copy(t = max(base.t, prefs.lastQueuedT + 1))
    queue.add(listOf(p)) // safe even if the upload below fails or the process dies
    prefs.lastQueuedT = p.t
    return when (val o = uploader.send(token, listOf(p))) {
      is Uploader.Outcome.Done -> {
        queue.remove(listOf(p.t))
        requestUpload(force = false)
        "sent"
      }
      is Uploader.Outcome.Stop -> {
        stopFromServer(o)
        "stopped"
      }
      is Uploader.Outcome.Retry -> {
        requestUpload(force = false)
        "queued"
      }
    }
  }

  // Last in the class: runs on the engine thread, which may start before the constructor has finished.
  init {
    post {
      Diagnostics.record(context, prefs)
      if (!prefs.token.isNullOrEmpty()) WatchdogWorker.schedule(context)
      requestUpload(force = false)
    }
  }

  // ---------------------------------------------------------------- status for the app

  fun status(): Map<String, Any?> {
    fun time(v: Long): Double? = if (v > 0) v.toDouble() else null
    val cfg = prefs.config
    return mapOf(
      "running" to TrackerService.isRunning,
      "wanted" to prefs.wanted,
      "hasToken" to !prefs.token.isNullOrEmpty(),
      "serverUrl" to prefs.serverUrl,
      "mode" to mode.name.lowercase(),
      "lastFixAt" to time(prefs.lastFixAt),
      "lastAcc" to prefs.lastAcc?.toDouble(),
      "lastSpd" to prefs.lastSpd?.toDouble(),
      "lastAcceptedAt" to time(prefs.lastAcceptedAt),
      "lastUploadAt" to time(prefs.lastUploadAt),
      "lastError" to prefs.lastError,
      "failures" to prefs.failures.toDouble(),
      "backoffUntil" to time(prefs.backoffUntil),
      "queueSize" to queue.size().toDouble(),
      "mockCount" to prefs.mockCount.toDouble(),
      "droppedCount" to prefs.droppedCount.toDouble(),
      "stopReason" to prefs.stopReason,
      "required" to prefs.required,
      "offDuty" to cfg.offDuty(),
      "config" to mapOf(
        "intervalSec" to cfg.intervalSec.toDouble(),
        "stoppedIntervalSec" to cfg.stoppedIntervalSec.toDouble(),
        "distanceM" to cfg.distanceM.toDouble(),
        "maxAccuracyM" to cfg.maxAccuracyM.toDouble(),
        "batchMax" to cfg.batchMax.toDouble(),
        "workDays" to cfg.workDays.toDouble(),
        "workStartMin" to cfg.workStartMin.toDouble(),
        "workEndMin" to cfg.workEndMin.toDouble(),
      ),
    )
  }
}
