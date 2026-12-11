package com.worldcall.app

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class IncomingCallActivity : AppCompatActivity() {

    companion object {
        const val ACTION_CLOSE_INCOMING_UI = "com.worldcall.app.CLOSE_INCOMING_UI"
    }

    private var callAttemptId: String = ""
    private var callerNumber: String = ""
    private var callerLabel: String = "Appel NETCALL"

    private val closeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            finish()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        callerNumber = intent.getStringExtra(NetCallCallService.EXTRA_NUMBER) ?: ""
        callerLabel = intent.getStringExtra(NetCallCallService.EXTRA_LABEL)
            ?.takeIf { it.isNotBlank() } ?: callerNumber.ifBlank { "Appel NETCALL" }
        callAttemptId = intent.getStringExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID) ?: ""

        buildUi()

        ContextCompat.registerReceiver(
            this,
            closeReceiver,
            IntentFilter(ACTION_CLOSE_INCOMING_UI),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        callerNumber = intent.getStringExtra(NetCallCallService.EXTRA_NUMBER) ?: callerNumber
        callerLabel = intent.getStringExtra(NetCallCallService.EXTRA_LABEL)
            ?.takeIf { it.isNotBlank() } ?: callerLabel
        callAttemptId = intent.getStringExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID) ?: callAttemptId
        buildUi()
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(closeReceiver)
        } catch (_: Exception) {
        }
        super.onDestroy()
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    private fun computeInitials(name: String): String {
        val parts = name.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (parts.isEmpty()) return "NC"
        if (parts.size == 1) return parts[0].take(2).uppercase()
        return (parts[0].take(1) + parts[1].take(1)).uppercase()
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Color.parseColor("#060E20"))
            setPadding(dp(28), dp(56), dp(28), dp(48))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val headerText = TextView(this).apply {
            text = "NETCALL · APPEL VOCAL ENTRANT"
            setTextColor(Color.parseColor("#93C5FD"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.08f
            gravity = Gravity.CENTER
        }
        root.addView(headerText)

        val spacerTop = android.view.View(this).apply {
            layoutParams = LinearLayout.LayoutParams(1, 0, 1f)
        }
        root.addView(spacerTop)

        val avatarBg = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor("#0E234B"))
            setStroke(dp(2), Color.parseColor("#1D6BFF"))
        }

        val avatarView = TextView(this).apply {
            text = computeInitials(callerLabel)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 32f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = avatarBg
            layoutParams = LinearLayout.LayoutParams(dp(104), dp(104)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        }
        root.addView(avatarView)

        val callerNameView = TextView(this).apply {
            text = callerLabel
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(24)
            }
        }
        root.addView(callerNameView)

        if (callerNumber.isNotBlank() && callerNumber != callerLabel) {
            val numberView = TextView(this).apply {
                text = callerNumber
                setTextColor(Color.parseColor("#93C5FD"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                typeface = Typeface.MONOSPACE
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    topMargin = dp(8)
                }
            }
            root.addView(numberView)
        }

        val statusView = TextView(this).apply {
            text = "Appel entrant chiffré..."
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
        }
        root.addView(statusView)

        val spacerBottom = android.view.View(this).apply {
            layoutParams = LinearLayout.LayoutParams(1, 0, 1.2f)
        }
        root.addView(spacerBottom)

        val buttonsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val rejectContainer = buildCallActionButton(
            bgColorHex = "#EF4444",
            iconRes = android.R.drawable.ic_menu_close_clear_cancel,
            label = "Refuser"
        ) {
            handleReject()
        }

        val gap = android.view.View(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(56), 1)
        }

        val acceptContainer = buildCallActionButton(
            bgColorHex = "#10B981",
            iconRes = android.R.drawable.sym_action_call,
            label = "Répondre"
        ) {
            handleAccept()
        }

        buttonsRow.addView(rejectContainer)
        buttonsRow.addView(gap)
        buttonsRow.addView(acceptContainer)
        root.addView(buttonsRow)

        setContentView(root)
    }

    private fun buildCallActionButton(
        bgColorHex: String,
        iconRes: Int,
        label: String,
        onClick: () -> Unit
    ): LinearLayout {
        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }

        val circle = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor(bgColorHex))
        }

        val btn = ImageButton(this).apply {
            setImageResource(iconRes)
            setColorFilter(Color.WHITE)
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            background = circle
            contentDescription = label
            layoutParams = LinearLayout.LayoutParams(dp(72), dp(72))
            setOnClickListener { onClick() }
        }

        val tv = TextView(this).apply {
            text = label
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
            }
        }

        wrapper.addView(btn)
        wrapper.addView(tv)
        return wrapper
    }

    private fun handleAccept() {
        try {
            val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
            if (km.isKeyguardLocked) {
                km.requestDismissKeyguard(this, null)
            }
        } catch (_: Exception) {
        }

        val stopServiceIntent = Intent(this, NetCallCallService::class.java).apply {
            action = NetCallCallService.ACTION_ENDED
        }
        startService(stopServiceIntent)

        val mainIntent = Intent(this, MainActivity::class.java).apply {
            action = MainActivity.ACTION_ACCEPT_CALL
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            putExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID, callAttemptId)
            putExtra(NetCallCallService.EXTRA_NUMBER, callerNumber)
            putExtra(NetCallCallService.EXTRA_LABEL, callerLabel)
        }
        startActivity(mainIntent)
        finish()
    }

    private fun handleReject() {
        val rejectBroadcast = Intent(MainActivity.ACTION_REJECT_CALL).apply {
            setPackage(packageName)
            putExtra(NetCallCallService.EXTRA_CALL_ATTEMPT_ID, callAttemptId)
        }
        sendBroadcast(rejectBroadcast)

        val stopServiceIntent = Intent(this, NetCallCallService::class.java).apply {
            action = NetCallCallService.ACTION_ENDED
        }
        startService(stopServiceIntent)
        finish()
    }
}
