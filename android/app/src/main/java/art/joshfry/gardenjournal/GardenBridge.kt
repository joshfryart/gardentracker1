package art.joshfry.gardenjournal

import android.content.ClipData
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream

/**
 * window.GardenApp: the page's way to the phone (see TEAM.md "Bridge").
 * Files come in as base64 chunks; save() copies them to Downloads/Garden Journal, saveBackup() to
 * Downloads/Garden Journal/Backups (newest 14 kept), share() opens the share sheet.
 * Methods run on the WebView's bridge thread, not the UI thread.
 */
class GardenBridge(private val act: MainActivity) {
    private companion object {
        const val FOLDER = "Garden Journal"
        const val KEEP_BACKUPS = 14
    }

    // ---- reminders ----

    /** json: [{id, at (epoch ms), title, text}] for the next 30 days. Replaces every earlier alarm. Returns "exact" or "close". */
    @JavascriptInterface fun schedule(json: String?): String = Reminders.schedule(act, json ?: "[]")

    @JavascriptInterface fun askNotify() { act.askNotify() }

    // ---- look ----

    @JavascriptInterface fun isNight(): Boolean = act.isNight()

    @JavascriptInterface fun setBars(dark: Boolean) { act.runOnUiThread { act.setBars(dark) } }

    // ---- app ----

    @JavascriptInterface fun version(): String = try {
        act.packageManager.getPackageInfo(act.packageName, 0).versionName ?: ""
    } catch (e: Exception) { "" }

    /**
     * Looks for a newer Garden Journal now and reports through window.GardenUpdate(state, text) or a toast.
     * token: a GitHub token for a private repo. A string (even "") replaces the saved token, "" clears it;
     * called with no argument (undefined / null) the saved token is used.
     */
    @JavascriptInterface fun checkUpdate(token: String?) {
        if (!token.isNullOrBlank() && token != "undefined" && token != "null") Updater.setToken(act, token.trim())
        Updater.checkNow(act)
    }

    // ---- files out ----

    private val root = File(act.cacheDir, "out")
    private var dir = root
    private val files = mutableListOf<Pair<File, String>>()
    private var out: FileOutputStream? = null

    /** Each batch gets its own folder, so a backup written in the background never removes files a share is still reading. */
    @JavascriptInterface fun reset() {
        out?.close(); out = null; files.clear()
        val old = System.currentTimeMillis() - 30 * 60 * 1000
        root.listFiles()?.forEach { if (it.isFile || it.lastModified() < old) it.deleteRecursively() }
        dir = File(root, System.nanoTime().toString()).apply { mkdirs() }
    }

    @JavascriptInterface fun begin(name: String?, mime: String?) {
        out?.close()
        if (dir == root) dir = File(root, System.nanoTime().toString())
        dir.mkdirs()
        val clean = (name ?: "file").replace(Regex("[^A-Za-z0-9._ -]"), "_").trim().ifEmpty { "file" }
        val f = File(dir, clean)
        files.removeAll { it.first.name == f.name }
        files.add(f to (mime ?: "application/octet-stream")); out = FileOutputStream(f)
    }

    @JavascriptInterface fun chunk(b64: String?) { if (b64 != null) out?.write(Base64.decode(b64, Base64.DEFAULT)) }

    @JavascriptInterface fun end() { out?.close(); out = null }

    @JavascriptInterface fun save(): String = try {
        end()
        if (files.isEmpty()) "Nothing to save"
        else if (Build.VERSION.SDK_INT >= 29) {
            val cr = act.contentResolver
            for ((f, mime) in files) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, f.name)
                    put(MediaStore.Downloads.MIME_TYPE, mimeFor(f.name, mime))
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER)
                }
                val uri: Uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: error("no space")
                cr.openOutputStream(uri)!!.use { o -> f.inputStream().use { it.copyTo(o) } }
            }
            "Saved ${count(files.size)} to Downloads › $FOLDER"
        } else {
            val d = File(act.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), FOLDER).apply { mkdirs() }
            for ((f, _) in files) f.copyTo(File(d, f.name), overwrite = true)
            "Saved ${count(files.size)} to ${d.absolutePath}"
        }
    } catch (e: Exception) { "Could not save: ${e.message}" }

    /**
     * Backup: Downloads/Garden Journal/Backups. A file with the same name is rewritten (so one backup a day
     * when the page names it by date), and only the newest 14 of this app's files there are kept.
     * Files there stay when the app is uninstalled, so a backup can be restored after a reinstall.
     */
    @JavascriptInterface fun saveBackup(): String = try {
        end()
        val base = { n: String -> n.replace(Regex(" \\(\\d+\\)(?=\\.[^.]*$)"), "") }
        if (files.isEmpty()) "Nothing to back up"
        else if (Build.VERSION.SDK_INT >= 29) {
            val cr = act.contentResolver
            val col = MediaStore.Downloads.EXTERNAL_CONTENT_URI
            val rel = Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER + "/Backups/"
            // our own files there, oldest first (other apps' files and those from before a reinstall are not listed)
            class Mine(val name: String, val uri: Uri, var time: Long)
            val mine = mutableListOf<Mine>()
            cr.query(col, arrayOf(MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME, MediaStore.Downloads.DATE_MODIFIED),
                "${MediaStore.Downloads.RELATIVE_PATH}=?", arrayOf(rel), null)?.use { c ->
                while (c.moveToNext()) mine.add(Mine(c.getString(1) ?: "", ContentUris.withAppendedId(col, c.getLong(0)), c.getLong(2)))
            }
            val now = System.currentTimeMillis() / 1000
            for ((f, mime) in files) {
                val hit = mine.firstOrNull { base(it.name) == f.name }
                val uri = hit?.uri ?: run {
                    val v = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, f.name)
                        put(MediaStore.Downloads.MIME_TYPE, mimeFor(f.name, mime))
                        put(MediaStore.Downloads.RELATIVE_PATH, rel)
                    }
                    (cr.insert(col, v) ?: error("no space")).also { mine.add(Mine(f.name, it, now)) }
                }
                hit?.time = now
                cr.openOutputStream(uri, "wt")!!.use { o -> f.inputStream().use { it.copyTo(o) } }
            }
            mine.sortedWith(compareBy<Mine>({ it.time }, { base(it.name) })).dropLast(KEEP_BACKUPS)
                .forEach { runCatching { cr.delete(it.uri, null, null) } }
            "Backed up to Downloads › $FOLDER › Backups"
        } else {
            val d = File(act.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "$FOLDER/Backups").apply { mkdirs() }
            for ((f, _) in files) f.copyTo(File(d, f.name), overwrite = true)
            (d.listFiles() ?: arrayOf()).filter { it.isFile }.sortedWith(compareBy<File>({ it.lastModified() }, { it.name }))
                .dropLast(KEEP_BACKUPS).forEach { it.delete() }
            "Backed up to ${d.absolutePath}"
        }
    } catch (e: Exception) { "Could not back up: ${e.message}" }

    @JavascriptInterface fun share(): String {
        end()
        if (files.isEmpty()) return "Nothing to share"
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
            act.runOnUiThread { act.startActivity(Intent.createChooser(i, "Share from Garden Journal")) }
            ""
        } catch (e: Exception) { "Could not share: ${e.message}" }
    }

    private fun count(n: Int) = if (n == 1) "1 file" else "$n files"

    /**
     * Downloads renames a file to match the type it is given (a .json saved as octet-stream can become .bin).
     * Use whatever type this phone links to the file's own extension, so the name is kept as is.
     */
    private fun mimeFor(name: String, fallback: String): String =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: fallback
}
