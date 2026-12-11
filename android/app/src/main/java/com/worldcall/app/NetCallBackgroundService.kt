package com.worldcall.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class NetCallBackgroundService : Service() {

    companion object {
        const val PREFS_NAME = "netcall_prefs"
        const val KEY_WAKE_TOKEN = "wake_token"
        const val KEY_WORLD_NUMBER = "world_number"

        const val CHANNEL_BG = "netcall_bg_listener"
        const val NOTIF_ID_BG = 2005

        const val ACTION_START = "com.worldcall.app.BG_START"
        const val ACTION_REFRESH_TOKEN = "com.worldcall.app.BG_REFRESH_TOKEN"
        const val ACTION_STOP = "com.worldcall.app.BG_STOP"

        fun ensureChannel(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val existing = nm.getNotificationChannel(CHANNEL_BG)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_BG,
                    "Réception d'appels en arrière-plan",
                    NotificationManager.IMPORTANCE_MIN
                ).apply {
                    description = "Maintient votre ligne NETCALL joignable même application fermée"
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var okHttpClient: OkHttpClient? = null
    private var webSocket: WebSocket? = null
    private var currentToken: String = ""
    private var activeCallAttemptId: String? = null
    private var reconnectAttempts = 0
    private var isStopping = false
    private var networkCallbackRegistered = false

    private val reconnectRunnable = Runnable {
        connectWakeSocket()
    }

    private val pingRunnable = object : Runnable {
        override fun run() {
            val ws = webSocket
            if (ws != null) {
                try {
                    ws.send("""{"type":"ping"}""")
                } catch (_: Exception) {
                }
            }
            handler.postDelayed(this, 25_000L)
        }
    }

    private val actionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            if (action == MainActivity.ACTION_REJECT_CALL) {
                val attemptId = intent.getStringExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID)
                    ?: activeCallAttemptId
                    ?: ""
                val ws = webSocket
                if (ws != null && attemptId.isNotBlank()) {
                    try {
                        val payload = JSONObject().apply {
                            put("type", "wake:reject")
                            put("callAttemptId", attemptId)
                        }
                        ws.send(payload.toString())
                    } catch (_: Exception) {
                    }
                }
                activeCallAttemptId = null
                val stopCallIntent = Intent(this@NetCallBackgroundService, NetCallCallService::class.java).apply {
                    this.action = NetCallCallService.ACTION_ENDED
                }
                startService(stopCallIntent)
            }
        }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            handler.post {
                if (!isStopping && webSocket == null && currentToken.isNotBlank()) {
                    reconnectAttempts = 0
                    connectWakeSocket()
                }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel(this)
        NetCallCallService.ensureChannels(this)

        okHttpClient = OkHttpClient.Builder()
            .pingInterval(25, TimeUnit.SECONDS)
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()

        val filter = IntentFilter().apply {
            addAction(MainActivity.ACTION_REJECT_CALL)
        }
        ContextCompat.registerReceiver(
            this,
            actionReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.registerDefaultNetworkCallback(networkCallback)
            networkCallbackRegistered = true
        } catch (_: Exception) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            isStopping = true
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        startBackgroundForeground()

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedToken = prefs.getString(KEY_WAKE_TOKEN, "")?.trim() ?: ""
        if (savedToken.isBlank()) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val tokenChanged = savedToken != currentToken
        currentToken = savedToken

        if (tokenChanged || intent?.action == ACTION_REFRESH_TOKEN || webSocket == null) {
            reconnectAttempts = 0
            disconnectSocket()
            connectWakeSocket()
        }

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedToken = prefs.getString(KEY_WAKE_TOKEN, "")?.trim() ?: ""
        if (savedToken.isNotBlank() && !isStopping) {
            try {
                val restartIntent = Intent(applicationContext, NetCallBackgroundService::class.java).apply {
                    action = ACTION_START
                }
                val piFlags = PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    PendingIntent.getForegroundService(applicationContext, 910, restartIntent, piFlags)
                } else {
                    PendingIntent.getService(applicationContext, 910, restartIntent, piFlags)
                }
                val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
                am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 1200L, pi)
            } catch (_: Exception) {
            }
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isStopping = true
        handler.removeCallbacks(reconnectRunnable)
        handler.removeCallbacks(pingRunnable)
        disconnectSocket()
        try {
            unregisterReceiver(actionReceiver)
        } catch (_: Exception) {
        }
        if (networkCallbackRegistered) {
            try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                cm.unregisterNetworkCallback(networkCallback)
            } catch (_: Exception) {
            }
        }
        okHttpClient?.dispatcher?.executorService?.shutdown()
        super.onDestroy()
    }

    private fun startBackgroundForeground() {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            205,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_BG)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("NETCALL")
            .setContentText("Ligne active pour recevoir les appels")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setSilent(true)
            .setOngoing(true)
            .setShowWhen(false)
            .setContentIntent(pi)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID_BG, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID_BG, notif)
        }
    }

    private fun buildWsUrl(): String {
        val uri = Uri.parse(BuildConfig.WORLDCALL_URL)
        val scheme = if ("http".equals(uri.scheme, ignoreCase = true)) "ws" else "wss"
        val portPart = if (uri.port != -1) ":${uri.port}" else ""
        return "$scheme://${uri.host}$portPart/ws"
    }

    private fun disconnectSocket() {
        handler.removeCallbacks(pingRunnable)
        try {
            webSocket?.close(1000, "Reconnect")
        } catch (_: Exception) {
        }
        webSocket = null
    }

    private fun scheduleReconnect() {
        if (isStopping || currentToken.isBlank()) return
        handler.removeCallbacks(reconnectRunnable)
        val delayMs = when (reconnectAttempts) {
            0 -> 2_000L
            1 -> 5_000L
            2 -> 10_000L
            else -> 20_000L
        }
        reconnectAttempts = (reconnectAttempts + 1).coerceAtMost(4)
        handler.postDelayed(reconnectRunnable, delayMs)
    }

    private fun connectWakeSocket() {
        if (isStopping || currentToken.isBlank()) return
        val client = okHttpClient ?: return

        val request = Request.Builder()
            .url(buildWsUrl())
            .build()

        val ws = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val auth = JSONObject().apply {
                    put("type", "wake-auth")
                    put("wakeToken", currentToken)
                }
                webSocket.send(auth.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val msg = try {
                    JSONObject(text)
                } catch (_: Exception) {
                    return
                }
                when (msg.optString("type")) {
                    "wake:ok" -> {
                        reconnectAttempts = 0
                        handler.removeCallbacks(pingRunnable)
                        handler.postDelayed(pingRunnable, 25_000L)
                    }
                    "wake:incoming_call" -> {
                        val attemptId = msg.optString("callAttemptId")
                        val from = msg.optString("from")
                        val fromMobile = msg.optString("fromMobile")
                        val fromName = msg.optString("fromName")
                        val displayNumber = if (fromMobile.isNotBlank() && fromMobile != "null") fromMobile else from
                        val displayLabel = if (fromName.isNotBlank() && fromName != "null") fromName else displayNumber

                        activeCallAttemptId = attemptId

                        handler.post {
                            val svcIntent = Intent(this@NetCallBackgroundService, NetCallCallService::class.java).apply {
                                action = NetCallCallService.ACTION_INCOMING
                                putExtra(NetCallCallService.EXTRA_NUMBER, displayNumber)
                                putExtra(NetCallCallService.EXTRA_LABEL, displayLabel)
                                putExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID, attemptId)
                            }
                            ContextCompat.startForegroundService(this@NetCallBackgroundService, svcIntent)

                            try {
                                val fullScreenIntent = Intent(this@NetCallBackgroundService, IncomingCallActivity::class.java).apply {
                                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                                        Intent.FLAG_ACTIVITY_CLEAR_TOP
                                    putExtra(NetCallCallService.EXTRA_NUMBER, displayNumber)
                                    putExtra(NetCallCallService.EXTRA_LABEL, displayLabel)
                                    putExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID, attemptId)
                                }
                                startActivity(fullScreenIntent)
                            } catch (_: Exception) {
                            }
                        }
                    }
                    "wake:cancel" -> {
                        val attemptId = msg.optString("callAttemptId")
                        if (activeCallAttemptId != null && attemptId.isNotBlank() && attemptId != activeCallAttemptId) {
                            return
                        }
                        val missed = msg.optBoolean("missed", false)
                        val callerLabel = msg.optString("callerLabel", "NETCALL")
                        activeCallAttemptId = null

                        handler.post {
                            sendBroadcast(Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING_UI).setPackage(packageName))
                            val svcIntent = Intent(this@NetCallBackgroundService, NetCallCallService::class.java).apply {
                                action = if (missed) NetCallCallService.ACTION_MISSED else NetCallCallService.ACTION_ENDED
                                putExtra(NetCallCallService.EXTRA_LABEL, callerLabel)
                            }
                            if (missed) {
                                ContextCompat.startForegroundService(this@NetCallBackgroundService, svcIntent)
                            } else {
                                startService(svcIntent)
                            }
                        }
                    }
                    "wake:handoff" -> {
                        activeCallAttemptId = null
                    }
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                handler.post {
                    if (this@NetCallBackgroundService.webSocket === webSocket) {
                        this@NetCallBackgroundService.webSocket = null
                        handler.removeCallbacks(pingRunnable)
                        if (code != 4003 && code != 4008) {
                            scheduleReconnect()
                        }
                    }
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                handler.post {
                    if (this@NetCallBackgroundService.webSocket === webSocket) {
                        this@NetCallBackgroundService.webSocket = null
                        handler.removeCallbacks(pingRunnable)
                        scheduleReconnect()
                    }
                }
            }
        })
        webSocket = ws
    }
}
