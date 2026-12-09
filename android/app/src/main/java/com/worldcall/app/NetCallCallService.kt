package com.worldcall.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class NetCallCallService : Service() {

    companion object {
        const val CHANNEL_INCOMING = "netcall_incoming_calls"
        const val CHANNEL_ONGOING = "netcall_active_calls"
        const val CHANNEL_MISSED = "netcall_missed_calls"

        const val NOTIF_ID_CALL = 2001
        const val NOTIF_ID_MISSED = 2002

        const val ACTION_INCOMING = "com.worldcall.app.ACTION_INCOMING"
        const val ACTION_OUTGOING = "com.worldcall.app.ACTION_OUTGOING"
        const val ACTION_CONNECTED = "com.worldcall.app.ACTION_CONNECTED"
        const val ACTION_ENDED = "com.worldcall.app.ACTION_ENDED"
        const val ACTION_MISSED = "com.worldcall.app.ACTION_MISSED"

        const val EXTRA_NUMBER = "extra_number"
        const val EXTRA_LABEL = "extra_label"

        fun ensureChannels(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

            val incoming = NotificationChannel(
                CHANNEL_INCOMING,
                "Appels entrants NETCALL",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alertes haute priorité pour les appels NETCALL entrants"
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    null
                )
                enableVibration(true)
            }

            val ongoing = NotificationChannel(
                CHANNEL_ONGOING,
                "Appel en cours",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Maintient l’audio WebRTC actif pendant un appel NETCALL"
            }

            val missed = NotificationChannel(
                CHANNEL_MISSED,
                "Appels manqués",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Notifications d’appels manqués NETCALL"
            }

            nm.createNotificationChannel(incoming)
            nm.createNotificationChannel(ongoing)
            nm.createNotificationChannel(missed)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: return START_NOT_STICKY
        val number = intent.getStringExtra(EXTRA_NUMBER) ?: ""
        val label = intent.getStringExtra(EXTRA_LABEL) ?: number.ifBlank { "NETCALL" }

        when (action) {
            ACTION_INCOMING -> showIncomingCall(label, number)
            ACTION_OUTGOING -> showActiveCall("Appel sortant vers $label", isOngoing = false)
            ACTION_CONNECTED -> showActiveCall("En communication avec $label", isOngoing = true)
            ACTION_MISSED -> {
                showMissedNotification(label)
                stopCallForeground()
            }
            ACTION_ENDED -> stopCallForeground()
        }
        return START_NOT_STICKY
    }

    private fun openMainIntent(callAction: String? = null): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (callAction != null) {
                action = callAction
            }
        }
        val reqCode = callAction?.hashCode() ?: 100
        return PendingIntent.getActivity(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun broadcastActionIntent(actionName: String, reqCode: Int): PendingIntent {
        val intent = Intent(actionName).setPackage(packageName)
        return PendingIntent.getBroadcast(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun showIncomingCall(label: String, number: String) {
        val fullScreen = openMainIntent(MainActivity.ACTION_NOTIFICATION_OPEN)
        val acceptPending = openMainIntent(MainActivity.ACTION_ACCEPT_CALL)
        val rejectPending = broadcastActionIntent(MainActivity.ACTION_REJECT_CALL, 302)

        val subtitle = if (number.isNotBlank() && number != label) {
            "$label ($number)"
        } else {
            label
        }

        val notif = NotificationCompat.Builder(this, CHANNEL_INCOMING)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("Appel entrant NETCALL")
            .setContentText(subtitle)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(fullScreen, true)
            .setContentIntent(fullScreen)
            .addAction(android.R.drawable.sym_action_call, "Répondre", acceptPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Refuser", rejectPending)
            .build()

        startCompatForeground(notif)
    }

    private fun showActiveCall(text: String, isOngoing: Boolean) {
        val openPending = openMainIntent(MainActivity.ACTION_NOTIFICATION_OPEN)
        val hangupPending = broadcastActionIntent(MainActivity.ACTION_HANGUP_CALL, 303)

        val notif = NotificationCompat.Builder(this, CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle("NETCALL")
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setUsesChronometer(isOngoing)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Raccrocher", hangupPending)
            .build()

        startCompatForeground(notif)
    }

    private fun showMissedNotification(label: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val openPending = openMainIntent(MainActivity.ACTION_NOTIFICATION_OPEN)
        val notif = NotificationCompat.Builder(this, CHANNEL_MISSED)
            .setSmallIcon(android.R.drawable.sym_call_missed)
            .setContentTitle("Appel manqué NETCALL")
            .setContentText(label)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()
        nm.notify(NOTIF_ID_MISSED, notif)
    }

    private fun startCompatForeground(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val hasMic = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            val type = if (hasMic) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
            }
            startForeground(NOTIF_ID_CALL, notification, type)
        } else {
            startForeground(NOTIF_ID_CALL, notification)
        }
    }

    private fun stopCallForeground() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }
}
