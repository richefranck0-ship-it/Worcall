package com.worldcall.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    companion object {
        private const val REQ_PERMISSIONS = 1001
        private const val REQ_WEB_MEDIA = 1002
        const val ACTION_ACCEPT_CALL = "com.worldcall.app.ACTION_ACCEPT_CALL"
        const val ACTION_REJECT_CALL = "com.worldcall.app.ACTION_REJECT_CALL"
        const val ACTION_HANGUP_CALL = "com.worldcall.app.ACTION_HANGUP_CALL"
        const val ACTION_NOTIFICATION_OPEN = "com.worldcall.app.ACTION_NOTIFICATION_OPEN"
    }

    private lateinit var webView: WebView
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var pendingWebResources: Array<String> = emptyArray()
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var phoneAccountHandle: PhoneAccountHandle? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        var results: Array<Uri>? = null
        if (result.resultCode == RESULT_OK && result.data != null) {
            result.data?.data?.let { uri ->
                results = arrayOf(uri)
            }
        }
        callback.onReceiveValue(results)
        filePathCallback = null
    }

    private val callActionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            when (action) {
                ACTION_ACCEPT_CALL, NetCallConnectionService.ACTION_TELECOM_ANSWER -> {
                    dispatchActionToWeb("accept")
                }
                ACTION_REJECT_CALL, NetCallConnectionService.ACTION_TELECOM_REJECT -> {
                    dispatchActionToWeb("reject")
                }
                ACTION_HANGUP_CALL, NetCallConnectionService.ACTION_TELECOM_DISCONNECT -> {
                    dispatchActionToWeb("hangup")
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        NetCallCallService.ensureChannels(this)
        registerTelecomAccount()
        requestStartupPermissions()

        webView = WebView(this)
        setContentView(webView)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = false
        settings.allowContentAccess = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.addJavascriptInterface(NetCallAndroidBridge(), "NetCallAndroid")

        val baseUri = Uri.parse(BuildConfig.WORLDCALL_URL)
        val baseHost = baseUri.host ?: ""

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                val scheme = uri.scheme ?: ""
                val host = uri.host ?: ""
                if ("https".equals(scheme, ignoreCase = true) && host.equals(baseHost, ignoreCase = true)) {
                    return false
                }
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (_: Exception) {
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val requested = request.resources ?: emptyArray()
                    val wantsAudio = requested.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    val wantsVideo = requested.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)

                    if (!wantsAudio && !wantsVideo) {
                        request.deny()
                        return@runOnUiThread
                    }

                    val neededAndroidPerms = mutableListOf<String>()
                    val grantableResources = mutableListOf<String>()

                    if (wantsAudio) {
                        grantableResources.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                        if (ContextCompat.checkSelfPermission(
                                this@MainActivity,
                                Manifest.permission.RECORD_AUDIO
                            ) != PackageManager.PERMISSION_GRANTED
                        ) {
                            neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
                        }
                    }

                    if (wantsVideo) {
                        grantableResources.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                        if (ContextCompat.checkSelfPermission(
                                this@MainActivity,
                                Manifest.permission.CAMERA
                            ) != PackageManager.PERMISSION_GRANTED
                        ) {
                            neededAndroidPerms.add(Manifest.permission.CAMERA)
                        }
                    }

                    if (neededAndroidPerms.isEmpty()) {
                        request.grant(grantableResources.toTypedArray())
                    } else {
                        pendingWebPermissionRequest = request
                        pendingWebResources = grantableResources.toTypedArray()
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            neededAndroidPerms.toTypedArray(),
                            REQ_WEB_MEDIA
                        )
                    }
                }
            }

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    fileChooserLauncher.launch(params.createIntent())
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val filter = IntentFilter().apply {
            addAction(ACTION_ACCEPT_CALL)
            addAction(ACTION_REJECT_CALL)
            addAction(ACTION_HANGUP_CALL)
            addAction(NetCallConnectionService.ACTION_TELECOM_ANSWER)
            addAction(NetCallConnectionService.ACTION_TELECOM_REJECT)
            addAction(NetCallConnectionService.ACTION_TELECOM_DISCONNECT)
        }
        ContextCompat.registerReceiver(
            this,
            callActionReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(BuildConfig.WORLDCALL_URL)
        }

        handleIntentAction(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntentAction(intent)
    }

    private fun handleIntentAction(intent: Intent?) {
        when (intent?.action) {
            ACTION_ACCEPT_CALL -> dispatchActionToWeb("accept")
            ACTION_REJECT_CALL -> dispatchActionToWeb("reject")
            ACTION_HANGUP_CALL -> dispatchActionToWeb("hangup")
        }
    }

    private fun dispatchActionToWeb(action: String) {
        if (!::webView.isInitialized) return
        webView.post {
            webView.evaluateJavascript(
                "window.__netcallHandleAndroidAction && window.__netcallHandleAndroidAction('$action');",
                null
            )
        }
    }

    private fun registerTelecomAccount() {
        try {
            val tm = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
            val handle = PhoneAccountHandle(
                ComponentName(this, NetCallConnectionService::class.java),
                "netcall_account"
            )
            val account = PhoneAccount.builder(handle, "NETCALL")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .build()
            tm.registerPhoneAccount(account)
            phoneAccountHandle = handle
        } catch (_: Exception) {
            // Some OEM devices restrict third-party Telecom registration
        }
    }

    private fun requestStartupPermissions() {
        val perms = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            perms.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (perms.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, perms.toTypedArray(), REQ_PERMISSIONS)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_WEB_MEDIA) {
            val req = pendingWebPermissionRequest
            val resources = pendingWebResources
            pendingWebPermissionRequest = null
            pendingWebResources = emptyArray()
            if (req != null) {
                val grantedAny = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
                if (grantedAny) {
                    req.grant(resources)
                } else {
                    req.deny()
                }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(callActionReceiver)
        } catch (_: Exception) {
        }
        super.onDestroy()
    }

    private fun startCallService(action: String, number: String, label: String) {
        val svcIntent = Intent(this, NetCallCallService::class.java).apply {
            this.action = action
            putExtra(NetCallCallService.EXTRA_NUMBER, number)
            putExtra(NetCallCallService.EXTRA_LABEL, label)
        }
        ContextCompat.startForegroundService(this, svcIntent)
    }

    inner class NetCallAndroidBridge {
        @JavascriptInterface
        fun onIncomingCall(fromNumber: String, callerLabel: String) {
            runOnUiThread {
                startCallService(NetCallCallService.ACTION_INCOMING, fromNumber, callerLabel)
                try {
                    val handle = phoneAccountHandle ?: return@runOnUiThread
                    val tm = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    val extras = Bundle().apply {
                        putString("caller_number", fromNumber)
                        putString("caller_label", callerLabel)
                    }
                    tm.addNewIncomingCall(handle, extras)
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun onOutgoingCall(toNumber: String, calleeLabel: String) {
            runOnUiThread {
                startCallService(NetCallCallService.ACTION_OUTGOING, toNumber, calleeLabel)
                try {
                    val handle = phoneAccountHandle ?: return@runOnUiThread
                    val tm = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    val extras = Bundle().apply {
                        putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
                    }
                    if (toNumber.isNotBlank()) {
                        tm.placeCall(Uri.fromParts("tel", toNumber, null), extras)
                    }
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun onCallConnected(peerNumber: String, peerLabel: String) {
            runOnUiThread {
                NetCallConnectionService.markConnected()
                startCallService(NetCallCallService.ACTION_CONNECTED, peerNumber, peerLabel)
            }
        }

        @JavascriptInterface
        fun onCallEnded(reason: String) {
            runOnUiThread {
                NetCallConnectionService.endActiveConnection()
                val svcIntent = Intent(this@MainActivity, NetCallCallService::class.java).apply {
                    action = NetCallCallService.ACTION_ENDED
                }
                startService(svcIntent)
            }
        }

        @JavascriptInterface
        fun onMissedCall(peerNumber: String, peerLabel: String) {
            runOnUiThread {
                NetCallConnectionService.endActiveConnection()
                startCallService(NetCallCallService.ACTION_MISSED, peerNumber, peerLabel)
            }
        }

        @JavascriptInterface
        fun requestNativePermissions() {
            runOnUiThread {
                requestStartupPermissions()
            }
        }

        @JavascriptInterface
        fun requestBatteryOptimizationExemption() {
            runOnUiThread {
                try {
                    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                    if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                        val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                        startActivity(intent)
                    }
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun getFcmToken(): String {
            val prefs = getSharedPreferences("netcall_prefs", Context.MODE_PRIVATE)
            return prefs.getString("fcm_token", "") ?: ""
        }
    }
}
