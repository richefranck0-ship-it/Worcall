package com.worldcall.app

import android.content.Intent
import android.net.Uri
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

class NetCallConnectionService : ConnectionService() {

    companion object {
        const val ACTION_TELECOM_ANSWER = "com.worldcall.app.TELECOM_ANSWER"
        const val ACTION_TELECOM_REJECT = "com.worldcall.app.TELECOM_REJECT"
        const val ACTION_TELECOM_DISCONNECT = "com.worldcall.app.TELECOM_DISCONNECT"

        @Volatile
        var activeConnection: NetCallConnection? = null
            private set

        fun markConnected() {
            activeConnection?.setActive()
        }

        fun endActiveConnection(causeCode: Int = DisconnectCause.LOCAL) {
            val conn = activeConnection ?: return
            conn.setDisconnected(DisconnectCause(causeCode))
            conn.destroy()
            activeConnection = null
        }
    }

    override fun onCreateIncomingConnection(
        connectionManagerPhoneAccount: PhoneAccountHandle?,
        request: ConnectionRequest?
    ): Connection {
        val conn = NetCallConnection()
        conn.connectionProperties = Connection.PROPERTY_SELF_MANAGED
        val extras = request?.extras
        val label = extras?.getString("caller_label") ?: "Appel NETCALL"
        val number = extras?.getString("caller_number") ?: ""
        if (number.isNotBlank()) {
            conn.setAddress(Uri.fromParts("tel", number, null), TelecomManager.PRESENTATION_ALLOWED)
        }
        conn.setCallerDisplayName(label, TelecomManager.PRESENTATION_ALLOWED)
        conn.setRinging()
        activeConnection = conn
        return conn
    }

    override fun onCreateOutgoingConnection(
        connectionManagerPhoneAccount: PhoneAccountHandle?,
        request: ConnectionRequest?
    ): Connection {
        val conn = NetCallConnection()
        conn.connectionProperties = Connection.PROPERTY_SELF_MANAGED
        val address = request?.address
        if (address != null) {
            conn.setAddress(address, TelecomManager.PRESENTATION_ALLOWED)
        }
        conn.setDialing()
        activeConnection = conn
        return conn
    }

    inner class NetCallConnection : Connection() {
        override fun onAnswer() {
            setActive()
            sendBroadcast(Intent(ACTION_TELECOM_ANSWER).setPackage(packageName))
        }

        override fun onReject() {
            setDisconnected(DisconnectCause(DisconnectCause.REJECTED))
            destroy()
            activeConnection = null
            sendBroadcast(Intent(ACTION_TELECOM_REJECT).setPackage(packageName))
        }

        override fun onDisconnect() {
            setDisconnected(DisconnectCause(DisconnectCause.LOCAL))
            destroy()
            activeConnection = null
            sendBroadcast(Intent(ACTION_TELECOM_DISCONNECT).setPackage(packageName))
        }

        override fun onAbort() {
            setDisconnected(DisconnectCause(DisconnectCause.CANCELED))
            destroy()
            activeConnection = null
            sendBroadcast(Intent(ACTION_TELECOM_DISCONNECT).setPackage(packageName))
        }
    }
}
