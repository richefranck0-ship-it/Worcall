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
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat

class NetCallCallService : Service() {

    companion object {
        const val CHANNEL_INCOMING = "netcall_incoming_calls_v2"
        const val CHANNEL_ONGOING = "netcall_active_calls_v2"
        const val CHANNEL_MISSED = "netcall_missed_calls_v2"

        const val NOTIF_ID_CALL = 2001
        const val NOTIF_ID_MISSED = 2002

        const val ACTION_INCOMING = "com.worldcall.app.ACTION_INCOMING"
        const val ACTION_OUTGOING = "com.worldcall.app.ACTION_OUTGOING"
        const val ACTION_CONNECTED = "com.worldcall.app.ACTION_CONNECTED"
        const val ACTION_ENDED = "com.worldcall.app.ACTION_ENDED"
        const val ACTION_MISSED = "com.worldcall.app.ACTION_MISSED"

        const val EXTRA_NUMBER = "extra_number"
        const val EXTRA_LABEL = "extra_label"
        const val EXTRA_CALL_ATTEMPT_ID = "extra_call_attempt_id"

        fun ensureChannels(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

            val ringAudioAttrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()

            val incoming = NotificationChannel(
                CHANNEL_INCOMING,
                "Appels entrants NETCALL",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alertes d'appel NETCALL avec sonnerie"
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    ringAudioAttrs
                )
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }

            val ongoing = NotificationChannel(
                CHANNEL_ONGOING,
                "Appel NETCALL en cours",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Maintient l’audio WebRTC actif pendant un appel"
                setSound(null, null)
                enableVibration(false)
            }

            val missed = NotificationChannel(
                CHANNEL_MISSED,
                "Appels manqués NETCALL",
                NotificationManager.IMPORTANCE_HIGH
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
        val attemptId = intent.getStringExtra(EXTRA_CALL_ATTEMPT_ID) ?: ""

        when (action) {
            ACTION_INCOMING -> showIncomingCall(label, number, attemptId)
            ACTION_OUTGOING -> showActiveCall(label, "Appel sortant...", isOngoing = false)
            ACTION_CONNECTED -> showActiveCall(label, "En communication", isOngoing = true)
            ACTION_MISSED -> {
                showMissedNotification(label)
                stopCallForeground()
            }
            ACTION_ENDED -> stopCallForeground()
        }
        return START_NOT_STICKY
    }

    private fun openMainIntent(
        callAction: String? = null,
        number: String = "",
        label: String = "",
        attemptId: String = ""
    ): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (callAction != null) {
                action = callAction
            }
            if (number.isNotBlank()) putExtra(EXTRA_NUMBER, number)
            if (label.isNotBlank()) putExtra(EXTRA_LABEL, label)
            if (attemptId.isNotBlank()) putExtra(EXTRA_CALL_ATTEMPT_ID, attemptId)
        }
        val reqCode = callAction?.hashCode() ?: 100
        return PendingIntent.getActivity(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun openIncomingActivityIntent(
        label: String,
        number: String,
        attemptId: String
    ): PendingIntent {
        val intent = Intent(this, IncomingCallActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_NUMBER, number)
            putExtra(EXTRA_LABEL, label)
            putExtra(EXTRA_CALL_ATTEMPT_ID, attemptId)
        }
        return PendingIntent.getActivity(
            this,
            309,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun broadcastActionIntent(
        actionName: String,
        reqCode: Int,
        attemptId: String = ""
    ): PendingIntent {
        val intent = Intent(actionName).apply {
            setPackage(packageName)
            if (attemptId.isNotBlank()) putExtra(EXTRA_CALL_ATTEMPT_ID, attemptId)
        }
        return PendingIntent.getBroadcast(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun showIncomingCall(label: String, number: String, attemptId: String) {
        val fullScreen = openIncomingActivityIntent(label, number, attemptId)
        val acceptPending = openMainIntent(MainActivity.ACTION_ACCEPT_CALL, number, label, attemptId)
        val rejectPending = broadcastActionIntent(MainActivity.ACTION_REJECT_CALL, 302, attemptId)

        val callerPerson = Person.Builder()
            .setName(label)
            .setImportant(true)
            .build()

        val subtitle = if (number.isNotBlank() && number != label) {
            "Appel vocal NETCALL · $number"
        } else {
            "Appel vocal NETCALL entrant"
        }

        val notif = NotificationCompat.Builder(this, CHANNEL_INCOMING)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(label)
            .setContentText(subtitle)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setColor(0xFF1D6BFF.toInt())
            .setColorized(true)
            .setOngoing(true)
            .setAutoCancel(false)
            .addPerson(callerPerson)
            .setStyle(
                NotificationCompat.CallStyle.forIncomingCall(
                    callerPerson,
                    rejectPending,
                    acceptPending
                )
            )
            .setFullScreenIntent(fullScreen, true)
            .setContentIntent(fullScreen)
            .build()

        notif.flags = notif.flags or Notification.FLAG_INSISTENT
        startCompatForeground(notif)
    }

    private fun showActiveCall(label: String, statusText: String, isOngoing: Boolean) {
        val openPending = openMainIntent(MainActivity.ACTION_NOTIFICATION_OPEN)
        val hangupPending = broadcastActionIntent(MainActivity.ACTION_HANGUP_CALL, 303)

        val peerPerson = Person.Builder()
            .setName(label)
            .setImportant(true)
            .build()

        val notif = NotificationCompat.Builder(this, CHANNEL_ONGOING)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle(label)
            .setContentText(statusText)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setColor(0xFF071026.toInt())
            .setOngoing(true)
            .setSilent(true)
            .setUsesChronometer(isOngoing)
            .addPerson(peerPerson)
            .setStyle(
                NotificationCompat.CallStyle.forOngoingCall(
                    peerPerson,
                    hangupPending
                )
            )
            .setContentIntent(openPending)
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
            .setColor(0xFFDC2626.toInt())
            .setPriority(NotificationCompat.PRIORITY_HIGH)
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
