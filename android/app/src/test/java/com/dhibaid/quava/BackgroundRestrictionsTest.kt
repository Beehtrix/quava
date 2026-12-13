package com.dhibaid.quava

import com.dhibaid.quava.service.BackgroundRestrictions
import com.dhibaid.quava.service.OemBatteryManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundRestrictionsTest {
    @Test
    fun brandWinsOverManufacturer() {
        // Redmi/Poco phones report Xiaomi as manufacturer; Honor used to report Huawei.
        assertEquals("Xiaomi", OemBatteryManager.forDevice("Redmi", "Xiaomi")?.displayName)
        assertEquals("Xiaomi", OemBatteryManager.forDevice("POCO", "Xiaomi")?.displayName)
        assertEquals("Honor", OemBatteryManager.forDevice("HONOR", "HUAWEI")?.displayName)
        assertEquals("Samsung", OemBatteryManager.forDevice("unknown", "samsung")?.displayName)
    }

    @Test
    fun stockAndroidHasNoVendorBatteryManager() {
        assertNull(OemBatteryManager.forDevice("google", "Google"))
        assertNull(OemBatteryManager.forDevice(null, null))
    }

    @Test
    fun everyVendorHasAGuide() {
        for (oem in OemBatteryManager.ALL) {
            assertTrue(oem.guideUrl, oem.guideUrl.startsWith("https://dontkillmyapp.com/"))
        }
    }

    @Test
    fun killWhileServiceRunningIsReported() {
        val fgs = BackgroundRestrictions.IMPORTANCE_FOREGROUND_SERVICE
        assertNotNull(BackgroundRestrictions.describeKill(BackgroundRestrictions.REASON_SIGNALED, fgs))
        assertNotNull(BackgroundRestrictions.describeKill(BackgroundRestrictions.REASON_EXCESSIVE_RESOURCE_USAGE, fgs))
        assertNotNull(BackgroundRestrictions.describeKill(BackgroundRestrictions.REASON_FREEZER, 100))
    }

    @Test
    fun ordinaryExitsAreNotReported() {
        val fgs = BackgroundRestrictions.IMPORTANCE_FOREGROUND_SERVICE
        // The user force-stopping the app is their choice, not a battery saver.
        assertNull(BackgroundRestrictions.describeKill(BackgroundRestrictions.REASON_USER_STOPPED, fgs))
        // A cached process being reclaimed is normal Android behaviour.
        assertNull(BackgroundRestrictions.describeKill(BackgroundRestrictions.REASON_SIGNALED, 400))
        // Crashes (4) are not a battery problem.
        assertNull(BackgroundRestrictions.describeKill(4, fgs))
    }
}
