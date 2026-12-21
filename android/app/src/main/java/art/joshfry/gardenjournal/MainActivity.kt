package art.joshfry.gardenjournal

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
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
        private val SAFE_HASH = Regex("^[A-Za-z0-9/_-]{1,60}$")
    }

    private lateinit var web: WebView
    private var pending: ValueCallback<Array<Uri>>? = null
    private var photo: File? = null

    // Reminders: ask once to show notifications (Android 13+), so a reminder can show when the app is closed
    private val notifAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    fun askNotify() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            runOnUiThread { try { notifAsk.launch(android.Manifest.permission.POST_NOTIFICATIONS) } catch (e: Exception) { } }
    }

    // Photo and file picker: gallery (one or many) or the camera for image inputs; any file for a backup restore
    private val pick = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val cb = pending; pending = null
        val uris = mutableListOf<Uri>()
        if (r.resultCode == Activity.RESULT_OK) {
            val data = r.data
            val clip = data?.clipData
            if (clip != null) for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
            else data?.data?.let { uris.add(it) }
            if (uris.isEmpty()) photo?.takeIf { it.length() > 0 }?.let { uris.add(FileProvider.getUriForFile(this, "$packageName.files", it)) }
        }
        cb?.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    /** A camera intent that writes to a fresh file in the cache, or null when the phone has no camera app. */
    private fun camera(): Intent? {
        val dir = File(cacheDir, "camera").apply { mkdirs() }
        val old = System.currentTimeMillis() - 60 * 60 * 1000
        dir.listFiles()?.forEach { if (it.lastModified() < old) it.delete() }
        val f = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        val u = FileProvider.getUriForFile(this, "$packageName.files", f)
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
            type = if (image) "image/*" else "*/*"
            if (multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        val c = Intent.createChooser(get, if (image) (if (multiple) "Add photos" else "Add a photo") else "Pick a file")
        if (image) camera()?.let { c.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(it)) }
        return c
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val loader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        web = WebView(this).apply {
            setBackgroundColor(if (isNight()) Color.rgb(0x2B, 0x21, 0x18) else Color.rgb(0xC8, 0xA6, 0x78))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false           // the asset loader serves the app; no file:// access needed
            settings.textZoom = zoom()                 // follow the phone's font size
            settings.setSupportZoom(false)
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? =
                    request?.url?.let { loader.shouldInterceptRequest(it) }

                // The app's own pages stay here; any outside link opens in the phone's browser.
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val u = request?.url ?: return true
                    if (u.host == HOST) return false
                    try { startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (e: ActivityNotFoundException) { }
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView?, cb: ValueCallback<Array<Uri>>?, params: FileChooserParams?): Boolean {
                    pending?.onReceiveValue(null); pending = cb
                    val image = params?.acceptTypes?.any { it.startsWith("image") } == true
                    val multiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
                    val capture = params?.isCaptureEnabled == true
                    return try { pick.launch(chooser(image, multiple, capture)); true } catch (e: Exception) { pending = null; false }
                }
            }
            addJavascriptInterface(GardenBridge(this@MainActivity), "GardenApp")
        }
        web.loadUrl(START + (hashOf(intent)?.let { "#$it" } ?: ""))   // the page keeps its data in IndexedDB
        setContentView(web)
        setBars(isNight())
        // Back: the page closes a sheet or steps back in its own history first; only then the app closes.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("(function(){try{return window.GardenBack ? GardenBack() === true : false}catch(e){return false}})()") { r ->
                    if (r != "true") { isEnabled = false; onBackPressedDispatcher.onBackPressed(); isEnabled = true }
                }
            }
        })
        Reminders.rearm(this)
        Updater.checkSoon(this)
    }

    /** A reminder notification was tapped while the app was open: go to its screen (#today). */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        hashOf(intent)?.let { js("location.hash = ${JSONObject.quote("#$it")}") }
    }

    private fun hashOf(i: Intent?): String? = i?.getStringExtra(EXTRA_HASH)?.takeIf { SAFE_HASH.matches(it) }

    private fun zoom(): Int = (resources.configuration.fontScale * 100).toInt().coerceIn(85, 200)

    /** Runs a line of page script on the UI thread (used by background work to report back). */
    fun js(code: String) = runOnUiThread { if (::web.isInitialized) web.evaluateJavascript(code, null) }

    /** Update check result: the page shows it if it has window.GardenUpdate(state, text), otherwise a toast. */
    fun tell(state: String, text: String) = runOnUiThread {
        if (!::web.isInitialized) return@runOnUiThread
        web.evaluateJavascript("(function(){try{if(window.GardenUpdate){GardenUpdate(${JSONObject.quote(state)},${JSONObject.quote(text)});return true}}catch(e){}return false})()") { r ->
            if (r != "true") Toast.makeText(this, text, Toast.LENGTH_LONG).show()
        }
    }

    fun isNight(): Boolean = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    /** Status and navigation bars match the page: kraft and label paper by day, soil ink at night. */
    fun setBars(dark: Boolean) {
        val status = if (dark) Color.rgb(0x2B, 0x21, 0x18) else Color.rgb(0xC8, 0xA6, 0x78)
        val nav = if (dark) Color.rgb(0x21, 0x1A, 0x13) else Color.rgb(0xF6, 0xF1, 0xE4)
        @Suppress("DEPRECATION") run { window.statusBarColor = status; window.navigationBarColor = nav }
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        web.settings.textZoom = zoom()
        web.evaluateJavascript("window.GardenLook && GardenLook()", null)
    }

    override fun onPause() { super.onPause(); web.onPause() }
    override fun onResume() { super.onResume(); web.onResume(); Updater.onResume(this) }
    override fun onDestroy() { pending?.onReceiveValue(null); pending = null; web.destroy(); super.onDestroy() }
}
