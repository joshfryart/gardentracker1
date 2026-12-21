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

/**
 * Garden reminders. The page hands over the alarms for the next 30 days ([{id, at, title, text}]);
 * they are kept in SharedPreferences, so a restart, an app update or simply opening the app can set them again.
 * Each alarm posts one notification; tapping it opens the app on #today.
 */
object Reminders {
    private const val CH = "garden"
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

    /** Replaces every alarm with the new list. Returns "exact" or "close" (the phone only allows alarms that may run a little late). */
    @Synchronized fun schedule(ctx: Context, json: String): String {
        val now = System.currentTimeMillis()
        val src = try { JSONArray(json) } catch (e: Exception) { JSONArray() }
        val items = (0 until src.length()).mapNotNull { src.optJSONObject(it) }
            .filter { it.optLong("at") > now }
            .sortedBy { it.optLong("at") }
            .take(MAX)
        val am = ctx.getSystemService(AlarmManager::class.java)
        val p = prefs(ctx)
        val old = p.getInt(KEY_COUNT, 0)
        for (i in 0 until old) fire(ctx, i, null).let { am.cancel(it); it.cancel() }
        val list = JSONArray().apply { items.forEach { put(it) } }
        p.edit().putString(KEY_LIST, list.toString()).putInt(KEY_COUNT, items.size).apply()
        return arm(ctx, list)
    }

    /** Sets the stored alarms again (after a restart, an update, or when the app opens). */
    @Synchronized fun rearm(ctx: Context) {
        val list = try { JSONArray(prefs(ctx).getString(KEY_LIST, "[]")) } catch (e: Exception) { JSONArray() }
        arm(ctx, list)
    }

    private fun arm(ctx: Context, list: JSONArray): String {
        val am = ctx.getSystemService(AlarmManager::class.java)
        val exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        val now = System.currentTimeMillis()
        for (i in 0 until list.length()) {
            val o = list.optJSONObject(i) ?: continue
            val at = o.optLong("at")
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

    fun show(ctx: Context, id: String, title: String, text: String) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH) == null) {
            nm.createNotificationChannel(NotificationChannel(CH, "Garden reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Watering, feeding and other garden jobs when they are due"
            })
        }
        val n = NotificationCompat.Builder(ctx, CH)
            .setSmallIcon(R.drawable.ic_notify)
            .setColor(0xFF2A3580.toInt())
            .setContentTitle(title.ifBlank { "Garden Journal" })
            .setContentText(text.ifBlank { "Something in the garden is due today." })
            .setStyle(NotificationCompat.BigTextStyle().bigText(text.ifBlank { "Something in the garden is due today." }))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(open(ctx))
            .setAutoCancel(true)
            .build()
        try { nm.notify(id.ifBlank { title }.hashCode(), n) } catch (e: SecurityException) { }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Reminders.show(ctx, intent.getStringExtra("id") ?: "", intent.getStringExtra("title") ?: "", intent.getStringExtra("text") ?: "")
    }
}

/** Alarms are cleared when the phone restarts (and may be after an update): set the stored ones again. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) Reminders.rearm(ctx)
    }
}
