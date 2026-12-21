package art.joshfry.gardenjournal

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

/**
 * Garden reminders. The page hands over the alarms for the next 30 days, one per morning
 * ([{id, at, day "YYYY-MM-DD", hour, title, text}], see bridge.js buildAlarms); they are kept in SharedPreferences,
 * so a restart, an app update, a clock or time zone change or simply opening the app can set them again.
 * Each alarm posts the morning's one notification (it replaces an older one); tapping it opens the app on #today.
 */
object Reminders {
    const val CHANNEL = "garden"
    private const val NOTE_ID = 1             // one garden notification at a time: today's replaces yesterday's
    private const val PREFS = "garden"
    private const val KEY_LIST = "alarms"
    private const val KEY_COUNT = "alarmCount"
    private const val REQ_BASE = 1000
    private const val MAX = 400               // Android allows an app about 500 alarms at once

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun fire(ctx: Context, i: Int, o: JSONObject?) = PendingIntent.getBroadcast(ctx, REQ_BASE + i,
        Intent(ctx, ReminderReceiver::class.java).apply {
            if (o != null) { putExtra("id", o.optString("id")); putExtra("title", o.optString("title")); putExtra("text", o.optString("text")) }
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /**
     * When an alarm should go off. With day + hour it is that hour on that day in the phone's current time zone
     * (so a trip or a clock change keeps reminders in the local morning); else the page's epoch time.
     */
    private fun atOf(o: JSONObject): Long {
        val day = o.optString("day")
        if (day.length == 10 && o.has("hour")) {
            try {
                return LocalDate.parse(day).atTime(o.optInt("hour").coerceIn(0, 23), 0)
                    .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
            } catch (e: Exception) { }
        }
        return o.optLong("at")
    }

    /** Replaces every alarm with the new list. Returns "exact" or "close" (the phone only allows alarms that may run a little late). */
    @Synchronized fun schedule(ctx: Context, json: String): String {
        val now = System.currentTimeMillis()
        val src = try { JSONArray(json) } catch (e: Exception) { JSONArray() }
        val items = (0 until src.length()).mapNotNull { src.optJSONObject(it) }
            .filter { atOf(it) > now }
            .sortedBy { atOf(it) }
            .take(MAX)
        val am = ctx.getSystemService(AlarmManager::class.java)
        val p = prefs(ctx)
        val old = p.getInt(KEY_COUNT, 0)
        for (i in 0 until old) fire(ctx, i, null).let { am.cancel(it); it.cancel() }
        val list = JSONArray().apply { items.forEach { put(it) } }
        p.edit().putString(KEY_LIST, list.toString()).putInt(KEY_COUNT, items.size).apply()
        return arm(ctx, list)
    }

    /** Sets the stored alarms again (after a restart, an update, a clock or time zone change, or when the app opens). */
    @Synchronized fun rearm(ctx: Context) {
        ensureChannel(ctx)
        val list = try { JSONArray(prefs(ctx).getString(KEY_LIST, "[]")) } catch (e: Exception) { JSONArray() }
        arm(ctx, list)
    }

    private fun arm(ctx: Context, list: JSONArray): String {
        val am = ctx.getSystemService(AlarmManager::class.java)
        // Exact alarms: always allowed before Android 12, by USE_EXACT_ALARM from 13, by SCHEDULE_EXACT_ALARM on 12.
        // If the phone says no, a near-time alarm (may come some minutes late) is fine for a morning reminder.
        val exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        val now = System.currentTimeMillis()
        for (i in 0 until list.length()) {
            val o = list.optJSONObject(i) ?: continue
            val at = atOf(o)
            if (at <= now) continue
            val pi = fire(ctx, i, o)
            try {
                if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
                else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } catch (e: SecurityException) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            }
        }
        return if (exact) "exact" else "close"
    }

    /** Opens the app on the Today screen. */
    private fun open(ctx: Context) = PendingIntent.getActivity(ctx, 1,
        Intent(ctx, MainActivity::class.java).putExtra(MainActivity.EXTRA_HASH, "today")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** The reminder channel, made before the first ask so it shows in the phone's settings. */
    fun ensureChannel(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Garden reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Watering, feeding and other garden jobs when they are due"
            })
        }
    }

    fun show(ctx: Context, id: String, title: String, text: String) {
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        ensureChannel(ctx)
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setColor(0xFF2A3580.toInt())
            .setContentTitle(title.ifBlank { "Garden Journal" })
            .setContentText(text.ifBlank { "Something in the garden is due today." })
            .setStyle(NotificationCompat.BigTextStyle().bigText(text.ifBlank { "Something in the garden is due today." }))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(open(ctx))
            .setAutoCancel(true)
            .build()
        // Without the notification permission (Android 13+) Android drops this quietly; the Today screen still shows it.
        try { nm.notify(NOTE_ID, n) } catch (e: SecurityException) { }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Reminders.show(ctx, intent.getStringExtra("id") ?: "", intent.getStringExtra("title") ?: "", intent.getStringExtra("text") ?: "")
    }
}

/**
 * Alarms are cleared when the phone restarts (and may be after an update), and a new time zone moves the local
 * morning: set the stored ones again. Also when exact alarms are allowed again (Android 12).
 */
class BootReceiver : BroadcastReceiver() {
    private val actions = setOf(
        Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
        Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
        "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED",
    )
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action in actions) Reminders.rearm(ctx)
    }
}
