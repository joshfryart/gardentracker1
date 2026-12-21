package art.joshfry.gardenjournal

import android.Manifest
import android.app.NotificationManager
import android.content.ClipData
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream

/**
 * window.GardenApp: the page's way to the phone (see TEAM.md "Bridge"; tools/check-bridge.mjs keeps bridge.js in step).
 * Files come in as base64 chunks; save() copies them to Downloads/Garden Journal, saveBackup() to
 * Downloads/Garden Journal/Backups (newest 14 kept), share() opens the share sheet.
 * Methods run one at a time on the WebView's bridge thread, not the UI thread. A Kotlin exception here reaches
 * the page as a JS error (bridge.js catches those); String parameters are nullable because the page may pass null.
 */
class GardenBridge(private val act: MainActivity) {
    private companion object {
        const val FOLDER = "Garden Journal"
        const val KEEP_BACKUPS = 14
        const val BACKUP_PREFIX = "garden-journal-backup"
        const val BUF = 64 * 1024
    }

    // ---- reminders ----

    /** json: [{id, at (epoch ms), day, hour, title, text}] for the next 30 days. Replaces every earlier alarm. Returns "exact" or "close". */
    @JavascriptInterface fun schedule(json: String?): String = Reminders.schedule(act, json ?: "[]")

    /** Asks for the notification permission (Android 13+). Android shows the question at most twice; after that it does nothing. */
    @JavascriptInterface fun askNotify() { act.askNotify() }

    /** "on" when garden reminders can show, "off" when notifications are off for the app or its reminder channel. */
    @JavascriptInterface fun notifyState(): String {
        if (!NotificationManagerCompat.from(act).areNotificationsEnabled()) return "off"
        val ch = act.getSystemService(NotificationManager::class.java)?.getNotificationChannel(Reminders.CHANNEL)
        return if (ch != null && ch.importance == NotificationManager.IMPORTANCE_NONE) "off" else "on"
    }

    /** Opens the phone's notification settings for this app (for when he said no and wants reminders after all). */
    @JavascriptInterface fun openNotifySettings() {
        Reminders.ensureChannel(act)
        act.runOnUiThread {
            try {
                act.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, act.packageName))
            } catch (e: Exception) { }
        }
    }

    // ---- look ----

    @JavascriptInterface fun isNight(): Boolean = act.isNight()

    @JavascriptInterface fun setBars(dark: Boolean) { act.runOnUiThread { act.setBars(dark) } }

    // ---- app ----

    @JavascriptInterface fun version(): String = try {
        act.packageManager.getPackageInfo(act.packageName, 0).versionName ?: ""
    } catch (e: Exception) { "" }

    /**
     * Looks for a newer Garden Journal now and reports through window.GardenUpdate(state, text) or a toast.
     * token: a GitHub token, only needed if the repo is ever private. A string replaces the saved token and "" clears it;
     * JS undefined (it arrives here as "undefined") or null keeps the saved one.
     */
    @JavascriptInterface fun checkUpdate(token: String?) {
        if (token != null && token != "undefined" && token != "null") Updater.setToken(act, token.trim())   // blank removes it
        Updater.checkNow(act)
    }

    /** Camera photos that came back after Android closed the app mid-shot: JSON array of page addresses, handed over once. */
    @JavascriptInterface fun takeRecoveredPhotos(): String = Recovered.take(act)

    // ---- files out ----

    private val root = File(act.cacheDir, "out")
    private var dir = root
    private val files = mutableListOf<Pair<File, String>>()
    private var out: FileOutputStream? = null
    /** Why the current batch could not be written (phone storage full, …); reported by save/saveBackup/share. */
    private var failed: String? = null

    private fun closeOut() {
        try { out?.close() } catch (e: Exception) { failed = failed ?: (e.message ?: "write failed") }
        out = null
    }

    /** Each batch gets its own folder, so a backup written in the background never removes files a share is still reading. */
    @JavascriptInterface fun reset() {
        closeOut(); files.clear(); failed = null
        val old = System.currentTimeMillis() - 30 * 60 * 1000
        root.listFiles()?.forEach { if (it.isFile || it.lastModified() < old) it.deleteRecursively() }
        dir = File(root, System.nanoTime().toString()).apply { mkdirs() }
    }

    @JavascriptInterface fun begin(name: String?, mime: String?) {
        closeOut()
        if (dir == root) dir = File(root, System.nanoTime().toString())
        dir.mkdirs()
        val f = File(dir, safeName(name))
        files.removeAll { it.first.name == f.name }
        try {
            out = FileOutputStream(f)
            files.add(f to (mime?.takeIf { it.contains('/') } ?: "application/octet-stream"))
        } catch (e: Exception) { failed = failed ?: (e.message ?: "could not write ${f.name}") }
    }

    @JavascriptInterface fun chunk(b64: String?) {
        val o = out ?: return
        if (b64 == null) return
        try { o.write(Base64.decode(b64, Base64.DEFAULT)) }
        catch (e: Exception) { failed = failed ?: (e.message ?: "write failed"); closeOut() }   // e.g. storage full: stop writing this file
    }

    @JavascriptInterface fun end() { closeOut() }

    @JavascriptInterface fun save(): String {
        end()
        if (files.isEmpty()) return "Nothing to save"
        failed?.let { dropBatch(); return "Could not save: $it" }
        return try {
            if (Build.VERSION.SDK_INT >= 29) {
                for ((f, mime) in files) insertDownload(f, mime, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER)
                "Saved ${count(files.size)} to Downloads › $FOLDER"
            } else {
                val (d, shared) = legacyDir(FOLDER)
                val made = files.map { (f, _) -> replaceFile(f, File(d, f.name)) }
                if (shared) scan(made)
                if (shared) "Saved ${count(files.size)} to Downloads › $FOLDER"
                else "Saved ${count(files.size)} to the app's own folder. Allow storage access to save to Downloads next time."
            }
        } catch (e: Exception) { "Could not save: ${e.message}" }
        finally { dropBatch() }   // the copy is made; free the cache (photos can be large)
    }

    /**
     * Backup: Downloads/Garden Journal/Backups. A file with the same name is replaced (so one backup a day
     * when the page names it by date), and only the newest 14 of this app's backups there are kept.
     * The new file is written in full first and the old one removed only after that, so a failed backup never
     * leaves the earlier good one cut short.
     * Files there stay when the app is uninstalled, so a backup can be restored after a reinstall.
     */
    @JavascriptInterface fun saveBackup(): String {
        end()
        if (files.isEmpty()) return "Nothing to back up"
        failed?.let { dropBatch(); return "Could not back up: $it" }
        val base = { n: String -> n.replace(Regex(" \\(\\d+\\)(?=\\.[^.]*$)"), "") }
        return try {
            if (Build.VERSION.SDK_INT >= 29) {
                val cr = act.contentResolver
                val col = MediaStore.Downloads.EXTERNAL_CONTENT_URI
                val rel = Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER + "/Backups/"
                // our own backups there, oldest first (other apps' files and those from before a reinstall are not listed)
                class Mine(var name: String, var uri: Uri, var time: Long)
                val mine = mutableListOf<Mine>()
                cr.query(col, arrayOf(MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME, MediaStore.Downloads.DATE_MODIFIED),
                    "${MediaStore.Downloads.RELATIVE_PATH}=?", arrayOf(rel), null)?.use { c ->
                    while (c.moveToNext()) {
                        val n = c.getString(1) ?: ""
                        if (n.startsWith(BACKUP_PREFIX)) mine.add(Mine(n, ContentUris.withAppendedId(col, c.getLong(0)), c.getLong(2)))
                    }
                }
                val now = System.currentTimeMillis() / 1000
                for ((f, mime) in files) {
                    val hit = mine.firstOrNull { base(it.name) == f.name }
                    // A new, complete file first (Downloads may name it "… (1).json" while the old one is there);
                    // only then the old one goes, and the new one takes back the plain name.
                    val uri = insertDownload(f, mime, rel)
                    if (hit == null) { mine.add(Mine(f.name, uri, now)); continue }
                    if (runCatching { cr.delete(hit.uri, null, null) > 0 }.getOrDefault(false)) {
                        runCatching { cr.update(uri, ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, f.name) }, null, null) }
                        hit.uri = uri; hit.name = f.name; hit.time = now
                    } else mine.add(Mine(f.name, uri, now))   // old one stays; the keep-14 rule removes it in time
                }
                mine.sortedWith(compareBy<Mine>({ it.time }, { base(it.name) })).dropLast(KEEP_BACKUPS)
                    .forEach { runCatching { cr.delete(it.uri, null, null) } }
                "Backed up to Downloads › $FOLDER › Backups"
            } else {
                val (d, shared) = legacyDir("$FOLDER/Backups")
                val made = files.map { (f, _) -> replaceFile(f, File(d, f.name)) }
                (d.listFiles() ?: arrayOf()).filter { it.isFile && it.name.startsWith(BACKUP_PREFIX) }
                    .sortedWith(compareBy<File>({ it.lastModified() }, { it.name }))
                    .dropLast(KEEP_BACKUPS).forEach { it.delete() }
                if (shared) { scan(made); "Backed up to Downloads › $FOLDER › Backups" }
                else "Backed up to the app's own folder, which is removed with the app. Allow storage access to back up to Downloads."
            }
        } catch (e: Exception) { "Could not back up: ${e.message}" }
        finally { dropBatch() }
    }

    @JavascriptInterface fun share(): String {
        end()
        if (files.isEmpty()) return "Nothing to share"
        failed?.let { return "Could not share: $it" }
        return try {
            val uris = ArrayList(files.map { FileProvider.getUriForFile(act, act.packageName + ".files", it.first) })
            val i = if (uris.size == 1) Intent(Intent.ACTION_SEND).apply {
                type = mimeFor(files[0].first.name, files[0].second)
                putExtra(Intent.EXTRA_STREAM, uris[0])
            } else Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = files.map { it.second.substringBefore('/') }.distinct().singleOrNull()?.let { "$it/*" } ?: "*/*"
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            }
            i.clipData = ClipData.newRawUri("", uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            // The files stay in the cache for the receiving app; the next batch (reset) clears them after 30 minutes.
            act.runOnUiThread { try { act.startActivity(Intent.createChooser(i, "Share from Garden Journal")) } catch (e: Exception) { } }
            ""
        } catch (e: Exception) { "Could not share: ${e.message}" }
    }

    // ---- helpers ----

    /** Android 10+: a new file in the shared Downloads collection, hidden from other apps until it is complete. */
    @RequiresApi(29)
    private fun insertDownload(f: File, mime: String, rel: String): Uri {
        val cr = act.contentResolver
        val v = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, f.name)
            put(MediaStore.Downloads.MIME_TYPE, mimeFor(f.name, mime))
            put(MediaStore.Downloads.RELATIVE_PATH, rel)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: error("Downloads is not available")
        try {
            write(uri, f, "w")
            cr.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            runCatching { cr.delete(uri, null, null) }   // no half-written file left behind
            throw e
        }
        return uri
    }

    private fun write(uri: Uri, f: File, mode: String) {
        (act.contentResolver.openOutputStream(uri, mode) ?: error("could not open ${f.name}")).use { o ->
            f.inputStream().use { it.copyTo(o, BUF) }
        }
    }

    /**
     * Android 8 and 9: copies src to dest through a hidden temporary file beside it, then renames that over dest,
     * so an existing dest stays whole until the new copy is complete (and stays as it was if the copy fails).
     */
    private fun replaceFile(src: File, dest: File): File {
        val tmp = File(dest.parentFile, ".${dest.name}.part")
        try {
            src.copyTo(tmp, overwrite = true)
            // Renaming over an existing file normally just works; if not, copy the finished file over it.
            if (!tmp.renameTo(dest)) tmp.copyTo(dest, overwrite = true)
        } finally { if (tmp.exists()) tmp.delete() }
        return dest
    }

    /**
     * Android 8 and 9: the shared Downloads folder when storage access is allowed (second value true); otherwise
     * ask for it and use the app's own folder this time, so nothing is lost.
     */
    @Suppress("DEPRECATION")
    private fun legacyDir(sub: String): Pair<File, Boolean> {
        if (act.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
            val d = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), sub)
            if (d.isDirectory || d.mkdirs()) return d to true
        }
        act.askStorage()
        val d = File(act.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: act.filesDir, sub).apply { mkdirs() }
        return d to false
    }

    /** Lets the Files app and a computer over USB see new files at once (Android 8 and 9). */
    private fun scan(made: List<File>) {
        runCatching { MediaScannerConnection.scanFile(act, made.map { it.absolutePath }.toTypedArray(), null, null) }
    }

    /** Removes this batch's cache copies (not used after a share: the receiving app may still be reading them). */
    private fun dropBatch() {
        if (dir != root) dir.deleteRecursively()
        files.clear(); dir = root
    }

    /** A file name that is safe in any folder: letters, digits and a few marks; no path, no leading dot; at most 120 characters. */
    private fun safeName(name: String?): String {
        var n = (name ?: "").replace(Regex("[^\\p{L}\\p{N}._ ()'-]"), "_").trim().trimStart('.', ' ')
        if (n.length > 120) {
            val ext = n.substringAfterLast('.', "").takeIf { it.length in 1..8 }?.let { ".$it" } ?: ""
            n = n.take(120 - ext.length).trimEnd() + ext
        }
        return n.ifEmpty { "file" }
    }

    private fun count(n: Int) = if (n == 1) "1 file" else "$n files"

    /**
     * Downloads renames a file to match the type it is given (a .json saved as octet-stream can become .bin).
     * Use whatever type this phone links to the file's own extension, so the name is kept as is.
     */
    private fun mimeFor(name: String, fallback: String): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: fallback
}
