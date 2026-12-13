package com.dhibaid.quava.service

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.net.toUri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.edit

/**
 * Everything that can stop Quava's foreground service from staying alive in
 * the background, checked in one place (issue #39).
 *
 * Quava only works while its TCP listener and mDNS advertisement keep
 * running. Three things commonly kill or freeze them, and each needs a
 * different fix from the user:
 *  - Android's own battery optimization (Doze/App Standby),
 *  - the per-app "Restricted" battery setting (Android 9+),
 *  - a manufacturer's battery manager layered on top (Xiaomi, Huawei, ...),
 *    which Android cannot report on; [recentKill] is the evidence that one
 *    of them acted anyway.
 */
object BackgroundRestrictions {

    data class Status(
        /** False while Android may defer or suspend Quava's network in Doze. */
        val ignoringBatteryOptimizations: Boolean,
        /** True when the user (or a vendor default) set battery usage to "Restricted". */
        val backgroundRestricted: Boolean,
        /** The vendor battery manager on this phone, if it is one known to kill apps. */
        val oem: OemBatteryManager?,
        /** The most recent time the system killed Quava while it was meant to stay running. */
        val recentKill: Kill?,
    ) {
        /** Whether anything here is worth telling the user about. */
        val needsAttention: Boolean
            get() = !ignoringBatteryOptimizations || backgroundRestricted || recentKill != null
    }

    data class Kill(val timestampMillis: Long, val description: String)

    fun check(context: Context): Status {
        val power = context.getSystemService(PowerManager::class.java)
        val activity = context.getSystemService(ActivityManager::class.java)
        return Status(
            ignoringBatteryOptimizations = power?.isIgnoringBatteryOptimizations(context.packageName) ?: true,
            backgroundRestricted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                    activity?.isBackgroundRestricted == true,
            oem = OemBatteryManager.forDevice(Build.BRAND, Build.MANUFACTURER),
            recentKill = recentKill(context, activity),
        )
    }

    /**
     * Opens Android's own "allow Quava to ignore battery optimization?" prompt.
     * Falls back to the full list of apps, then to Quava's app info page, on
     * builds that strip the prompt out.
     */
    @SuppressLint("BatteryLife") // Keeping a background connection alive is Quava's core function.
    fun exemptionIntents(context: Context): List<Intent> = listOf(
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:${context.packageName}".toUri()),
        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
        appInfoIntent(context),
    )

    /** Quava's app info page, where battery usage can be set to "Unrestricted". */
    fun appInfoIntent(context: Context): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri())

    /** The vendor's own background/auto-start screen, if one is installed on this phone. */
    fun oemSettingsIntent(context: Context, oem: OemBatteryManager): Intent? =
        oem.settingsScreens
            .map { Intent().setComponent(it).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            .firstOrNull { canOpen(context, it) }

    /**
     * Whether this app may start the activity. Vendors often keep the class
     * but stop exporting it in later releases (ColorOS 16 does), and
     * resolving alone doesn't catch that.
     */
    private fun canOpen(context: Context, intent: Intent): Boolean {
        val info = context.packageManager.resolveActivity(intent, 0)?.activityInfo ?: return false
        return info.exported && (info.permission == null ||
            context.checkSelfPermission(info.permission) == PackageManager.PERMISSION_GRANTED)
    }

    /**
     * Starts the first intent the system can handle. Vendor builds are
     * inconsistent about which settings screens exist, so every caller
     * passes a list of fallbacks.
     */
    fun launchFirst(context: Context, intents: List<Intent>): Boolean {
        for (intent in intents) {
            try {
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (_: Exception) {
                // ActivityNotFoundException or a vendor SecurityException; try the next one.
            }
        }
        return false
    }

    /** Hides the current kill report until the system kills Quava again. */
    fun acknowledgeKill(context: Context, kill: Kill) {
        prefs(context).edit { putLong(KEY_ACKNOWLEDGED_KILL, kill.timestampMillis) }
    }

    private fun recentKill(context: Context, activity: ActivityManager?): Kill? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || activity == null) return null
        val exits = runCatching {
            activity.getHistoricalProcessExitReasons(context.packageName, 0, MAX_EXITS_CHECKED)
        }.getOrNull() ?: return null

        val acknowledged = prefs(context).getLong(KEY_ACKNOWLEDGED_KILL, 0L)
        val oldest = System.currentTimeMillis() - KILL_REPORT_WINDOW_MS

        // Newest first: only the latest exit matters. An older kill followed
        // by a clean exit (e.g. the user stopped the app) is no longer news.
        val latest = exits.firstOrNull() ?: return null
        if (latest.timestamp <= acknowledged || latest.timestamp < oldest) return null
        val description = describeKill(latest.reason, latest.importance) ?: return null
        return Kill(latest.timestamp, description)
    }

    /**
     * Decides whether a process exit was the system or a vendor battery
     * manager killing Quava while its foreground service should have kept it
     * alive, and says so in plain words. Returns null for every other exit:
     * crashes, updates, the user force-stopping it, or the system reclaiming
     * an app that was only cached anyway.
     *
     * Takes the raw [android.app.ApplicationExitInfo] values so it can be
     * unit-tested without a device.
     */
    internal fun describeKill(reason: Int, importance: Int): String? {
        // A process at foreground-service importance or better was supposed
        // to be protected. Anything lower (cached, background) is fair game
        // for the system and not a sign of an aggressive battery manager.
        if (importance > IMPORTANCE_FOREGROUND_SERVICE) return null
        return when (reason) {
            REASON_LOW_MEMORY -> "Android closed Quava to free up memory."
            REASON_EXCESSIVE_RESOURCE_USAGE -> "Android closed Quava for using too much battery in the background."
            REASON_FREEZER -> "Android froze Quava in the background."
            REASON_SIGNALED, REASON_OTHER, REASON_UNKNOWN -> "Quava was closed in the background, most likely by a battery saver."
            else -> null
        }
    }

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // android.app.ApplicationExitInfo / ActivityManager.RunningAppProcessInfo
    // values, kept as plain ints so describeKill() runs on any API level.
    internal const val REASON_UNKNOWN = 0
    internal const val REASON_SIGNALED = 2
    internal const val REASON_LOW_MEMORY = 3
    internal const val REASON_EXCESSIVE_RESOURCE_USAGE = 9
    internal const val REASON_USER_STOPPED = 11
    internal const val REASON_OTHER = 13
    internal const val REASON_FREEZER = 14
    internal const val IMPORTANCE_FOREGROUND_SERVICE = 125

    private const val PREFS = "background_restrictions"
    private const val KEY_ACKNOWLEDGED_KILL = "acknowledged_kill"
    private const val MAX_EXITS_CHECKED = 1
    private const val KILL_REPORT_WINDOW_MS = 7L * 24 * 60 * 60 * 1000
}
