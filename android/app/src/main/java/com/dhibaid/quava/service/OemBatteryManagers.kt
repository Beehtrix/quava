package com.dhibaid.quava.service

import android.content.ComponentName

/**
 * Manufacturers that ship their own battery manager on top of Android's.
 * These managers kill or freeze apps that keep a background connection open
 * (exactly what Quava's foreground service does) even when Android itself
 * would leave them alone, and each hides its switch in a different place.
 *
 * The activities below are the vendors' own "auto-start" / "app launch" /
 * "background activity" screens, as documented by dontkillmyapp.com. They are
 * not public API: every one is checked with the package manager before it is
 * offered, and a missing one simply isn't shown.
 */
data class OemBatteryManager(
    /** Brand name to show the user, e.g. "Xiaomi". */
    val displayName: String,
    /** Page on dontkillmyapp.com with step-by-step instructions. */
    val guideSlug: String,
    /** Vendor settings screens to try, most specific first. */
    val settingsScreens: List<ComponentName>,
) {
    val guideUrl: String get() = "https://dontkillmyapp.com/$guideSlug"

    companion object {
        private fun screen(pkg: String, cls: String) = ComponentName(pkg, cls)

        private val XIAOMI = OemBatteryManager(
            "Xiaomi", "xiaomi", listOf(
                screen("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
                screen("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"),
            )
        )
        private val HUAWEI = OemBatteryManager(
            "Huawei", "huawei", listOf(
                screen("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
                screen("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
            )
        )
        private val HONOR = HUAWEI.copy(displayName = "Honor", guideSlug = "huawei")
        private val SAMSUNG = OemBatteryManager(
            "Samsung", "samsung", listOf(
                screen("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
                screen("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"),
                screen("com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity"),
            )
        )
        private val OPPO = OemBatteryManager(
            "Oppo", "oppo", listOf(
                screen("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
                screen("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
                screen("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
            )
        )
        private val REALME = OPPO.copy(displayName = "Realme", guideSlug = "realme")
        private val ONEPLUS = OemBatteryManager(
            "OnePlus", "oneplus", listOf(
                screen("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
            ) + OPPO.settingsScreens // OxygenOS 12+ is built on ColorOS
        )
        private val VIVO = OemBatteryManager(
            "Vivo", "vivo", listOf(
                screen("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
                screen("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
                screen("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
            )
        )
        private val ASUS = OemBatteryManager(
            "Asus", "asus", listOf(
                screen("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"),
                screen("com.asus.mobilemanager", "com.asus.mobilemanager.entry.FunctionActivity"),
            )
        )
        private val MEIZU = OemBatteryManager("Meizu", "meizu", emptyList())
        private val NOKIA = OemBatteryManager("Nokia", "nokia", emptyList())
        private val LENOVO = OemBatteryManager("Lenovo", "lenovo", emptyList())
        private val SONY = OemBatteryManager("Sony", "sony", emptyList())

        /** Every vendor package above, for the manifest's <queries> and tests. */
        val ALL: List<OemBatteryManager> = listOf(
            XIAOMI, HUAWEI, HONOR, SAMSUNG, OPPO, REALME, ONEPLUS, VIVO, ASUS, MEIZU, NOKIA, LENOVO, SONY,
        )

        /**
         * Picks the battery manager for a device from [android.os.Build.BRAND]
         * and [android.os.Build.MANUFACTURER]. Brand is checked first: Redmi
         * and Poco phones report Xiaomi as manufacturer, and Honor phones
         * made before the split still say Huawei.
         */
        fun forDevice(brand: String?, manufacturer: String?): OemBatteryManager? {
            fun match(value: String?): OemBatteryManager? = when (value?.trim()?.lowercase()) {
                "xiaomi", "redmi", "poco" -> XIAOMI
                "huawei" -> HUAWEI
                "honor" -> HONOR
                "samsung" -> SAMSUNG
                "oppo" -> OPPO
                "realme" -> REALME
                "oneplus" -> ONEPLUS
                "vivo", "iqoo" -> VIVO
                "asus" -> ASUS
                "meizu" -> MEIZU
                "nokia", "hmd global" -> NOKIA
                "lenovo" -> LENOVO
                "sony" -> SONY
                else -> null
            }
            return match(brand) ?: match(manufacturer)
        }
    }
}
