package com.worldcall.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            NetCallCallService.ensureChannels(context)
            val prefs = context.getSharedPreferences(NetCallBackgroundService.PREFS_NAME, Context.MODE_PRIVATE)
            val wakeToken = prefs.getString(NetCallBackgroundService.KEY_WAKE_TOKEN, "") ?: ""
            if (wakeToken.isNotBlank()) {
                val svc = Intent(context, NetCallBackgroundService::class.java).apply {
                    this.action = NetCallBackgroundService.ACTION_START
                }
                try {
                    ContextCompat.startForegroundService(context, svc)
                } catch (_: Exception) {
                    // Android 12+ may restrict boot FGS start on some OEMs until app opens
                }
            }
        }
    }
}
