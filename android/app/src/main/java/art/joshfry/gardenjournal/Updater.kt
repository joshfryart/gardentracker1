package art.joshfry.gardenjournal

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * In-app updates. Each merge to main publishes a signed build as the newest release of joshfryart/gardentracker1
 * with two files: version.json ({"code": N, "version": "0.1.N"}) and garden-journal.apk.
 * The repo is public, so no token is needed (GitHub allows about 60 checks an hour per network without one).
 * A saved token (Settings › update token; sent only to api.github.com) is only for a private repo; a token GitHub
 * refuses is dropped for that check, so a stale one never blocks updates. Until a release exists the check on
 * opening says nothing and the Settings check says there is none yet.
 * Android only installs the update over this app when both are signed with the same key, so the garden stays.
 */
object Updater {
    private const val API = "https://api.github.com/repos/joshfryart/gardentracker1/releases/latest"
    private const val APK = "garden-journal.apk"
    private const val VERSION = "version.json"
    private const val PREFS = "garden"
    private const val KEY_TOKEN = "updateToken"

    /** limited: GitHub's hourly allowance for this network is used up (403/429 with no requests remaining). */
    private class HttpError(val code: Int, val limited: Boolean = false) : Exception("HTTP $code")
    private class Release(val code: Long, val name: String, val apkUrl: String)

    /** Saves the update token; null or blank removes it. */
    fun setToken(ctx: Context, token: String?) {
        val e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (token.isNullOrBlank()) e.remove(KEY_TOKEN) else e.putString(KEY_TOKEN, token)
        e.apply()
    }

    private fun token(ctx: Context): String? =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() }

    private fun installedCode(a: Activity): Long {
        val pi = a.packageManager.getPackageInfo(a.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }

    /** GET with GitHub's redirects followed by hand: https only, and the token goes to api.github.com only (never to the file host). */
    private fun open(url: String, token: String?, accept: String): HttpURLConnection {
        var u = URL(url)
        repeat(5) {
            require(u.protocol == "https") { "not https" }
            val c = u.openConnection() as HttpURLConnection
            c.instanceFollowRedirects = false; c.connectTimeout = 10_000; c.readTimeout = 30_000
            c.setRequestProperty("User-Agent", "GardenJournal")
            c.setRequestProperty("Accept", accept)
            if (u.host == "api.github.com") {
                c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28")
                if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
            }
            val code = c.responseCode
            if (code in 300..399) {
                val next = URL(u, c.getHeaderField("Location") ?: throw Exception("no redirect"))
                c.disconnect(); u = next
            } else {
                if (code != 200) {
                    val limited = code == 429 || (code == 403 && c.getHeaderField("X-RateLimit-Remaining") == "0")
                    c.disconnect(); throw HttpError(code, limited)
                }
                return c
            }
        }
        throw Exception("too many redirects")
    }

    private fun readJson(c: HttpURLConnection): JSONObject =
        try { c.inputStream.use { JSONObject(it.readBytes().decodeToString()) } } finally { c.disconnect() }

    /** The newest published release: its version.json and the API address of its APK. */
    private fun latest(token: String?): Release {
        val rel = readJson(open(API, token, "application/vnd.github+json"))
        val assets = rel.optJSONArray("assets") ?: JSONArray()
        var verUrl: String? = null
        var apkUrl: String? = null
        for (i in 0 until assets.length()) {
            val a = assets.optJSONObject(i) ?: continue
            when (a.optString("name")) {
                VERSION -> verUrl = a.optString("url")
                APK -> apkUrl = a.optString("url")
            }
        }
        val vu = verUrl?.takeIf { it.startsWith("https://api.github.com/") } ?: throw Exception("no version.json")
        val au = apkUrl?.takeIf { it.startsWith("https://api.github.com/") } ?: throw Exception("no APK")
        val v = readJson(open(vu, token, "application/octet-stream"))
        return Release(v.optLong("code"), v.optString("version"), au)
    }

    /** latest(), and once more without the token if GitHub refused it (the repo is public, so none is needed). */
    private fun latestRelease(token: String?): Pair<Release, String?> = try {
        latest(token) to token
    } catch (e: HttpError) {
        if (token != null && (e.code == 401 || (e.code == 403 && !e.limited))) latest(null) to null else throw e
    }

    /** On open: offer a newer build if there is one; offline, rate-limited, or no release yet: say nothing. */
    fun checkSoon(a: Activity) = Thread {
        runCatching {
            val (r, t) = latestRelease(token(a))
            if (r.code > installedCode(a)) a.runOnUiThread { offer(a, r, t) }
        }
    }.start()

    /** From Settings: check now and always say what happened. */
    fun checkNow(a: MainActivity) = Thread {
        val t = token(a)
        try {
            val (r, used) = latestRelease(t)
            val mine = installedCode(a)
            if (r.code > mine) {
                a.tell("available", "Garden Journal ${r.name} is ready.")
                a.runOnUiThread { offer(a, r, used) }
            } else a.tell("current", "You have the newest Garden Journal (${a.packageManager.getPackageInfo(a.packageName, 0).versionName}).")
        } catch (e: HttpError) {
            a.tell(if (e.code == 404) "current" else "error", when {
                e.limited -> "GitHub has had too many update checks from this network for now. Try again in an hour."
                e.code == 404 -> "No update has been published yet."
                (e.code == 401 || e.code == 403) && t != null -> "GitHub did not accept the token. Check it in Settings."
                else -> "Could not check for updates (GitHub said ${e.code}). Try again later."
            })
        } catch (e: Exception) {
            a.tell("error", "Could not check for updates. Try again when you're online.")
        }
    }.start()

    private fun offer(a: Activity, r: Release, token: String?) {
        if (a.isFinishing || a.isDestroyed) return
        AlertDialog.Builder(a)
            .setTitle("Update to ${r.name}?")
            .setMessage("A newer Garden Journal is ready. Your plants, photos and reminders stay.")
            .setPositiveButton("Update") { _, _ -> download(a, r, token) }
            .setNegativeButton("Later", null)
            .show()
    }

    private fun download(a: Activity, r: Release, token: String?) {
        Toast.makeText(a, "Downloading ${r.name}…", Toast.LENGTH_SHORT).show()
        Thread {
            val f = File(File(a.cacheDir, "update").apply { mkdirs() }, APK)
            val ok = runCatching {
                val c = open(r.apkUrl, token, "application/octet-stream")
                try { c.inputStream.use { i -> f.outputStream().use { i.copyTo(it) } } } finally { c.disconnect() }
                // a real APK is a zip of a few megabytes; anything else is an error page
                f.length() > 200_000L && f.inputStream().use { it.read() == 'P'.code && it.read() == 'K'.code } && isNewerGardenJournal(a, f)
            }.getOrDefault(false)
            a.runOnUiThread {
                if (!ok) { f.delete(); Toast.makeText(a, "Could not download the update. Try again later.", Toast.LENGTH_LONG).show() }
                else install(a, f)
            }
        }.start()
    }

    /** The download is this app (same package) and newer than what is installed; Android checks the signature itself. */
    private fun isNewerGardenJournal(a: Activity, f: File): Boolean {
        @Suppress("DEPRECATION") val info = a.packageManager.getPackageArchiveInfo(f.path, 0) ?: return false
        val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        return info.packageName == a.packageName && code > installedCode(a)
    }

    private var waiting: File? = null

    /** Back from the "install unknown apps" setting: carry on with the downloaded update. */
    fun onResume(a: Activity) {
        val f = waiting ?: return
        if (!a.packageManager.canRequestPackageInstalls()) return
        waiting = null; if (f.exists()) install(a, f)
    }

    private fun install(a: Activity, f: File) {
        if (!a.packageManager.canRequestPackageInstalls()) {
            waiting = f
            Toast.makeText(a, "Allow Garden Journal to install updates, then come back.", Toast.LENGTH_LONG).show()
            try { a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.packageName))) }
            catch (e: ActivityNotFoundException) { waiting = null }
            return
        }
        val uri = FileProvider.getUriForFile(a, "${a.packageName}.files", f)
        // The system installer asks to update; with the same signing key the garden (app data) stays.
        try {
            a.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(a, "This phone could not open the update.", Toast.LENGTH_LONG).show()
        }
    }
}
