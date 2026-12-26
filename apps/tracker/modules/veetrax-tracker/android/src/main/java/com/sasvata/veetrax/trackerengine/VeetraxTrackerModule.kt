package com.sasvata.veetrax.trackerengine

import android.content.Context
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS bridge ("VeetraxTracker"). Thin: it writes prefs, starts / stops the service and forwards to the [Engine].
 * Tracking itself never needs the JS runtime.
 */
class VeetraxTrackerModule : Module() {

  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val engine: Engine
    get() = Engine.get(context)

  override fun definition() = ModuleDefinition {
    Name("VeetraxTracker")

    OnCreate {
      appContext.reactContext?.let { CrashLog.install(it) }
    }

    /** Saves credentials + config, sets wanted and starts the service. Returns "started", "no_token", "no_permission" or an error text. */
    AsyncFunction("start") { token: String, serverUrl: String?, config: Map<String, Any?>? ->
      val prefs = engine.prefs
      if (token.isBlank()) return@AsyncFunction "no_token"
      prefs.token = token
      if (!serverUrl.isNullOrBlank()) prefs.serverUrl = serverUrl
      if (config != null) prefs.config = TrackerConfig.merge(prefs.config, config)
      if (!Starter.hasLocationPermission(context)) return@AsyncFunction "no_permission"
      prefs.stopReason = null
      prefs.stopWhy = null
      prefs.wanted = true
      WatchdogWorker.schedule(context)
      if (TrackerService.isRunning) {
        engine.post { it.reconfigure() }
        return@AsyncFunction "started"
      }
      if (Starter.start(context, "app")) "started" else (prefs.lastError ?: "Could not start tracking")
    }

    /** Stops tracking; [why] says what asked for it (the Stop button or a server check). Queued points are still uploaded. */
    AsyncFunction("stop") { why: String? ->
      val prefs = engine.prefs
      // The Stop button can't turn off tracking the administrator requires. A server check still can.
      if (prefs.required && why?.startsWith("server") != true) return@AsyncFunction false
      prefs.stopWhy = why ?: "app (no reason given)"
      prefs.wanted = false
      prefs.stopReason = null
      // The watchdog keeps running: it asks the server whether tracking must be on.
      Starter.stop(context)
      true
    }

    Function("isRunning") {
      TrackerService.isRunning
    }

    AsyncFunction("getStatus") { promise: Promise ->
      engine.post { promise.resolve(it.status()) }
    }

    AsyncFunction("setConfig") { config: Map<String, Any?> ->
      engine.post { it.applyConfig(TrackerConfig.merge(it.prefs.config, config)) }
      true
    }

    /**
     * The server address in use. [buildUrl] (the app build's address) is stored only when the phone has none yet:
     * a stored address (the build an install started with, or a server move) always wins. App 1.5.0+.
     */
    AsyncFunction("initServerUrl") { buildUrl: String? ->
      val prefs = engine.prefs
      if (!prefs.hasServerUrl && !buildUrl.isNullOrBlank()) prefs.serverUrl = buildUrl
      prefs.serverUrl
    }

    /** Activation screen "Demo account" (live / demo server), before activation. Kept through deactivation (Prefs.clear). */
    AsyncFunction("setServerUrl") { url: String ->
      if (url.isNotBlank()) engine.prefs.serverUrl = url
      engine.prefs.serverUrl
    }

    /** Stores the token (after activation) without starting tracking. */
    AsyncFunction("setCredentials") { token: String, serverUrl: String? ->
      engine.prefs.token = token
      if (!serverUrl.isNullOrBlank()) engine.prefs.serverUrl = serverUrl
      true
    }

    /** Fresh fix → queued SOS point → sent alone at once. Resolves "sent" | "queued" | "rejected" | "no_location" | "no_token" | "stopped". */
    AsyncFunction("sendSos") { promise: Promise ->
      engine.sendSos { result -> promise.resolve(result) }
    }

    /** Upload the queue now, ignoring the backoff ("Upload now" button). */
    AsyncFunction("flush") {
      engine.post { it.requestUpload(force = true) }
      true
    }

    /** Delivers the queue before signing out; resolves with how many points could not be sent. */
    AsyncFunction("uploadNow") { promise: Promise ->
      engine.post { promise.resolve(it.uploadNow().toDouble()) }
    }

    /** Clears the INACTIVE stop reason after the server accepts the token again. */
    AsyncFunction("resetStopReason") {
      engine.prefs.stopReason = null
      true
    }

    /** Sign-out: stop and delete token, queue and status. */
    AsyncFunction("clear") { promise: Promise ->
      engine.post {
        it.clearAll()
        promise.resolve(true)
      }
    }

    /** Opens the OEM autostart / background settings screen. Resolves "oem" | "app_details" | "none". */
    AsyncFunction("openAutostartSettings") {
      OemSettings.open(context, appContext.currentActivity)
    }

    /** True when this manufacturer has a known autostart screen (Xiaomi, Oppo, Realme, Vivo, OnePlus, Samsung, …). */
    Function("hasOemAutostart") {
      OemSettings.candidates().isNotEmpty()
    }

    Function("manufacturer") {
      Build.MANUFACTURER ?: ""
    }

    /** The last native crash report (then cleared), or null: the app sends it to the server on start. */
    Function("takeCrash") {
      CrashLog.take(context)
    }

    /** Android ID for this app on this phone: the same after an update or reinstall (restores the activation). */
    Function("installId") {
      Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
    }

    /** The language for the notifications shown here. */
    Function("setLanguage") { code: String ->
      engine.prefs.language = code
      Notifications.refresh(context)
    }

    /** The token the engine keeps for uploads (survives an update even if the app's secure storage did not). */
    Function("savedToken") {
      engine.prefs.token ?: ""
    }

    /** The Wi-Fi name (SSID) the phone is connected to, for the office Wi-Fi check at Check In; null when unknown. */
    Function("wifiName") {
      try {
        val wm = context.getSystemService(Context.WIFI_SERVICE) as? android.net.wifi.WifiManager
        @Suppress("DEPRECATION")
        val ssid = wm?.connectionInfo?.ssid?.trim()?.removeSurrounding("\"")
        if (ssid.isNullOrBlank() || ssid == "<unknown ssid>") null else ssid
      } catch (e: Exception) {
        null
      }
    }

    /** Phone details for crash / support reports. */
    Function("deviceInfo") {
      mapOf("manufacturer" to (Build.MANUFACTURER ?: ""), "model" to (Build.MODEL ?: ""), "android" to (Build.VERSION.RELEASE ?: ""), "sdk" to Build.VERSION.SDK_INT.toDouble())
    }
  }
}
