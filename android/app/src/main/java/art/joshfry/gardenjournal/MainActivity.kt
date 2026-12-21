package art.joshfry.gardenjournal

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.MediaStore
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File

/**
 * Garden Journal: one offline web app (assets/www) in a WebView. The page is served from the asset loader's
 * https origin so ES modules and IndexedDB work as on a normal site; nothing is fetched from the network.
 * Files, reminders and updates go through GardenBridge, exposed to the page as window.GardenApp.
 */
class MainActivity : ComponentActivity() {
    companion object {
        const val HOST = "appassets.androidplatform.net"
        const val START = "https://$HOST/assets/www/index.html"
        const val EXTRA_HASH = "hash"
        private const val STATE_PHOTO = "cameraFile"
        private const val STATE_HASH = "hash"
        /** Saved once this activity has acted on its intent's hash, so a restart does not act on it again. */
        private const val STATE_INTENT_DONE = "intentHashDone"
        /** A hash a notification may open (only simple routes such as "today"). */
        private val SAFE_HASH = Regex("^[A-Za-z0-9/_-]{1,60}$")
        /** A hash the app itself was on (route, id, small query), put back after Android restarts the activity. */
        private val SAFE_STATE = Regex("^[A-Za-z0-9/_?=&.%-]{1,200}$")
        /** Link schemes handed to other apps; anything else (intent:, file:, content:, javascript:) is ignored. */
        private val OUTSIDE = setOf("http", "https", "mailto", "tel", "geo")

        // Potting Bench grounds (tokens.css): kraft behind the page, label paper under the bottom nav
        private const val LIGHT_KRAFT = 0xFFC8A678.toInt()
        private const val LIGHT_PAPER = 0xFFF6F1E4.toInt()
        private const val DARK_KRAFT = 0xFF1A140F.toInt()
        private const val DARK_PAPER = 0xFF43382C.toInt()

        /** When the page's renderer last died (elapsed ms), so a crash loop ends instead of repeating. */
        private var lastRendererGone = 0L
    }

    private lateinit var web: WebView
    /** True once the renderer died and this WebView was destroyed; nothing may touch `web` after that. */
    private var webGone = false
    /** The page's address as of its last navigation (hash routes included), kept for a restart. */
    private var lastUrl: String? = null
    private var pending: ValueCallback<Array<Uri>>? = null
    /** The file the camera was asked to write; kept across a restart so the photo is not lost. */
    private var photo: File? = null
    /** True once the page has finished loading; until then a notification's screen waits in pendingHash. */
    private var pageLoaded = false
    private var pendingHash: String? = null

    private val live get() = ::web.isInitialized && !webGone

    // Reminders: ask once to show notifications (Android 13+), so a reminder can show when the app is closed
    private val notifAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    fun askNotify() {
        Reminders.ensureChannel(this)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            runOnUiThread { try { notifAsk.launch(android.Manifest.permission.POST_NOTIFICATIONS) } catch (e: Exception) { } }
    }

    // Android 8 and 9: the shared Downloads folder needs the storage permission (asked when a save first needs it)
    private val storageAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    fun askStorage() = runOnUiThread {
        try { storageAsk.launch(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) } catch (e: Exception) { }
    }

    // Photo and file picker: gallery (one or many) or the camera for image inputs; any file for a backup restore.
    // The page's callback gets exactly one answer: the picked files, or null when he backed out.
    private val pick = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val cb = pending; pending = null
        val shot = photo?.takeIf { it.isFile && it.length() > 0 }   // the camera wrote the photo
        photo = null
        val uris = mutableListOf<Uri>()
        if (r.resultCode == Activity.RESULT_OK) {
            // Prefer our own file: some camera apps also return a thumbnail or their own copy in the result.
            if (shot != null) uris.add(fileUri(shot))
            else {
                val data = r.data
                val clip = data?.clipData
                if (clip != null) for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
                else data?.data?.let { uris.add(it) }
            }
        }
        if (cb != null) cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
        else if (shot != null && r.resultCode == Activity.RESULT_OK) {
            // Android closed the app while the camera was open: the page that asked is gone, so keep the photo
            // for the new page to collect (bridge.recoveredPhotos()).
            Recovered.keep(this, shot)
            js("window.GardenRecovered && GardenRecovered()")
        }
    }

    private fun fileUri(f: File): Uri = FileProvider.getUriForFile(this, "$packageName.files", f)

    /** A camera intent that writes to a fresh file in the cache, or null when the phone has no camera app. */
    private fun camera(): Intent? {
        val dir = File(cacheDir, "camera").apply { mkdirs() }
        val old = System.currentTimeMillis() - 60 * 60 * 1000
        dir.listFiles()?.forEach { if (it.lastModified() < old) it.delete() }
        val f = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        val u = fileUri(f)
        val cam = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, u); clipData = ClipData.newRawUri("", u)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        if (cam.resolveActivity(packageManager) == null) return null
        photo = f
        return cam
    }

    private fun chooser(image: Boolean, multiple: Boolean, captureOnly: Boolean): Intent {
        photo = null
        if (image && captureOnly) camera()?.let { return it }
        val get = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (image) "image/*" else "*/*"   // a backup .json often has no proper type in Downloads, so any file
            if (multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        val c = Intent.createChooser(get, if (image) (if (multiple) "Add photos" else "Add a photo") else "Pick a file")
        if (image) camera()?.let { c.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(it)) }
        return c
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A camera shot that may still come back to us after Android restarted the app
        photo = savedInstanceState?.getString(STATE_PHOTO)?.let { File(it) }?.takeIf { it.path.startsWith(cacheDir.path) }
        Recovered.clean(this)

        // Page inspection from a computer only in debuggable builds
        WebView.setWebContentsDebuggingEnabled((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0)

        val loader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/recovered/", WebViewAssetLoader.InternalStoragePathHandler(this, Recovered.dir(this)))
            .build()
        val night = isNight()
        web = WebView(this).apply {
            setBackgroundColor(if (night) DARK_KRAFT else LIGHT_KRAFT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false           // the asset loader serves the app; no file:// access needed
            settings.allowContentAccess = false        // nor content:// (picked files reach the page through the chooser, not by URL)
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setGeolocationEnabled(false)
            settings.safeBrowsingEnabled = true
            settings.textZoom = zoom()                 // follow the phone's font size
            settings.setSupportZoom(false)
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                    val u = request?.url ?: return null
                    loader.shouldInterceptRequest(u)?.let { return it }
                    // The app works offline: nothing may load from anywhere else (the page's CSP says the same).
                    return if (u.host != HOST && (u.scheme == "http" || u.scheme == "https"))
                        WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    else null
                }

                // The app's own pages stay here; an outside link opens in the phone's browser (or mail, phone, maps).
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val u = request?.url ?: return true
                    if (u.host == HOST && u.scheme == "https") return false
                    if (u.scheme in OUTSIDE) {
                        try { startActivity(Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (e: ActivityNotFoundException) { }
                    }
                    return true
                }

                override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                    if (url != null) lastUrl = url
                }

                // A notification tapped while the page was still loading (e.g. Android restarting the app from its
                // saved state): go to its screen now that the page can route.
                override fun onPageFinished(view: WebView?, url: String?) {
                    if (view !== web || webGone) return
                    pageLoaded = true
                    pendingHash?.let { pendingHash = null; goTo(it) }
                }

                // The page's renderer was killed (low memory) or crashed. Returning false would crash the whole app;
                // instead throw this WebView away and start the activity again: the garden lives in IndexedDB.
                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                    if (view !== web || webGone) return true
                    webGone = true
                    pending = null                     // it belonged to the dead WebView
                    (web.parent as? ViewGroup)?.removeView(web)
                    web.destroy()
                    val now = SystemClock.elapsedRealtime()
                    val loop = lastRendererGone != 0L && now - lastRendererGone < 15_000
                    lastRendererGone = now
                    if (loop) finish() else recreate()  // twice in a row: stop rather than loop
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView?, cb: ValueCallback<Array<Uri>>?, params: FileChooserParams?): Boolean {
                    pending?.onReceiveValue(null); pending = cb
                    val image = params?.acceptTypes?.any { it.startsWith("image") } == true
                    val multiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
                    val capture = params?.isCaptureEnabled == true
                    // Returning false tells WebView we did not take the callback, so it must not be called then.
                    return try { pick.launch(chooser(image, multiple, capture)); true } catch (e: Exception) { pending = null; photo = null; false }
                }
            }
            addJavascriptInterface(GardenBridge(this@MainActivity), "GardenApp")
        }
        // A notification's screen first, unless this activity already acted on that intent before a restart (Android
        // hands a restored activity its first intent again); otherwise, after a restart, the screen he was on.
        val fresh = hashOf(intent)?.takeIf { savedInstanceState?.getBoolean(STATE_INTENT_DONE) != true }
        val hash = fresh ?: savedInstanceState?.getString(STATE_HASH)?.takeIf { SAFE_STATE.matches(it) }
        web.loadUrl(START + (hash?.let { "#$it" } ?: ""))   // the page keeps its data in IndexedDB
        setContentView(web)
        setBars(night)
        // Back: the page closes a sheet or steps back in its own history first; only then the app closes.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!live) { closeApp(); return }
                web.evaluateJavascript("(function(){try{return window.GardenBack ? GardenBack() === true : false}catch(e){return false}})()") { r ->
                    if (r != "true") closeApp()
                }
            }
            private fun closeApp() { isEnabled = false; onBackPressedDispatcher.onBackPressed(); isEnabled = true }
        })
        Reminders.rearm(this)
        Updater.checkSoon(this)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        photo?.let { outState.putString(STATE_PHOTO, it.absolutePath) }
        outState.putBoolean(STATE_INTENT_DONE, true)
        val url = (if (live) runCatching { web.url }.getOrNull() else null) ?: lastUrl
        url?.substringAfter('#', "")?.takeIf { it.isNotEmpty() }?.let { outState.putString(STATE_HASH, it) }
    }

    /**
     * A reminder notification was tapped while the app was open: go to its screen (#today). When Android has just
     * restarted the app from its saved state, this comes before the page has loaded, so the screen waits until it has.
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val h = hashOf(intent) ?: return
        if (pageLoaded) goTo(h) else pendingHash = h
    }

    private fun goTo(hash: String) = js("location.hash = ${JSONObject.quote("#$hash")}")

    private fun hashOf(i: Intent?): String? = i?.getStringExtra(EXTRA_HASH)?.takeIf { SAFE_HASH.matches(it) }

    private fun zoom(): Int = (resources.configuration.fontScale * 100).toInt().coerceIn(85, 200)

    /** Runs a line of page script on the UI thread (used by background work to report back). */
    fun js(code: String) = runOnUiThread { if (live) web.evaluateJavascript(code, null) }

    /** Update check result: the page shows it if it has window.GardenUpdate(state, text), otherwise a toast. */
    fun tell(state: String, text: String) = runOnUiThread {
        if (!live) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); return@runOnUiThread }
        web.evaluateJavascript("(function(){try{if(window.GardenUpdate){GardenUpdate(${JSONObject.quote(state)},${JSONObject.quote(text)});return true}}catch(e){}return false})()") { r ->
            if (r != "true") Toast.makeText(this, text, Toast.LENGTH_LONG).show()
        }
    }

    fun isNight(): Boolean = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    /** Status and navigation bars match the page: kraft above, label paper under the bottom nav, by day and at night. */
    fun setBars(dark: Boolean) {
        val status = if (dark) DARK_KRAFT else LIGHT_KRAFT
        val nav = if (dark) DARK_PAPER else LIGHT_PAPER
        @Suppress("DEPRECATION") run { window.statusBarColor = status; window.navigationBarColor = nav }
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark
        }
        if (live) web.setBackgroundColor(status)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!live) return
        web.settings.textZoom = zoom()
        // Night mode or font size changed while the app is open (uiMode is handled here, so no restart)
        web.evaluateJavascript("window.GardenLook && GardenLook()", null)
    }

    override fun onPause() { super.onPause(); if (live) web.onPause() }
    override fun onResume() { super.onResume(); if (live) web.onResume(); Updater.onResume(this) }
    override fun onDestroy() {
        pending?.onReceiveValue(null); pending = null
        if (live) { (web.parent as? ViewGroup)?.removeView(web); web.destroy() }
        super.onDestroy()
    }
}

/**
 * Camera photos that came back after Android had closed the app (the page that asked for them was gone).
 * They wait in cache/recovered, served to the page at https://appassets.androidplatform.net/recovered/<name>,
 * until the page takes them (GardenApp.takeRecoveredPhotos) or two days pass.
 */
object Recovered {
    private const val PREFS = "garden"
    private const val KEY = "recoveredPhotos"
    private val NAME = Regex("^[A-Za-z0-9._-]{1,80}$")

    fun dir(ctx: Context) = File(ctx.cacheDir, "recovered").apply { mkdirs() }

    @Synchronized fun keep(ctx: Context, f: File) {
        val dest = File(dir(ctx), f.name)
        if (!f.renameTo(dest)) runCatching { f.copyTo(dest, overwrite = true); f.delete() }
        if (!dest.isFile) return
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = runCatching { JSONArray(p.getString(KEY, "[]")) }.getOrDefault(JSONArray()).put(dest.name)
        p.edit().putString(KEY, list.toString()).apply()
    }

    /** The page's addresses of the waiting photos (a JSON array); they are forgotten here, the files stay until clean(). */
    @Synchronized fun take(ctx: Context): String {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = runCatching { JSONArray(p.getString(KEY, "[]")) }.getOrDefault(JSONArray())
        p.edit().remove(KEY).apply()
        val out = JSONArray()
        for (i in 0 until list.length()) {
            val n = list.optString(i)
            if (NAME.matches(n) && File(dir(ctx), n).isFile) out.put("https://${MainActivity.HOST}/recovered/$n")
        }
        return out.toString()
    }

    fun clean(ctx: Context) {
        val old = System.currentTimeMillis() - 2L * 24 * 60 * 60 * 1000
        dir(ctx).listFiles()?.forEach { if (it.lastModified() < old) it.delete() }
    }
}
