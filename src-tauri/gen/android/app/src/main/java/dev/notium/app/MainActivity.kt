package dev.notium.app

import android.Manifest
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.Settings
import android.provider.OpenableColumns
import android.util.Log
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : TauriActivity() {
  private val tag = "Notium"
  private var targetRefreshRate = 120f
  private var activeWebView: WebView? = null
  private var pendingExportBytes: ByteArray? = null
  private val openedFiles = mutableListOf<JSONObject>()
  /** URIs opened with write permission: the only ones writeOpenedFile writes. */
  private val writableUris = mutableSetOf<String>()

  /** Queues a Markdown file sent with ACTION_VIEW and tells the web layer to open it. */
  private fun queueOpenedFile(intent: Intent?) {
    if (intent?.action != Intent.ACTION_VIEW) return
    val uri = intent.data ?: return
    try {
      val content = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return
      var name = "Markdown"
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst() && !c.isNull(0)) name = c.getString(0)
      }
      name = name.replace(Regex("\\.(md|markdown|txt)$", RegexOption.IGNORE_CASE), "")
      val text = String(content, Charsets.UTF_8)
      // Many file managers grant read only; the web layer then shows the file read-only.
      val granted = checkUriPermission(
        uri, android.os.Process.myPid(), android.os.Process.myUid(),
        Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      ) == android.content.pm.PackageManager.PERMISSION_GRANTED
      // Text that does not round-trip (not UTF-8) would be corrupted by a write-back.
      val writable = granted && text.toByteArray(Charsets.UTF_8).contentEquals(content)
      if (writable) {
        if (intent.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION != 0) {
          try {
            contentResolver.takePersistableUriPermission(
              uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            )
          } catch (e: SecurityException) {
            Log.w(tag, "No persistable permission for $uri", e)
          }
        }
        synchronized(writableUris) { writableUris.add(uri.toString()) }
      }
      val file = JSONObject().apply {
        put("path", JSONObject.NULL)
        put("uri", uri.toString())
        put("name", name)
        put("content", text)
        put("writable", writable)
      }
      synchronized(openedFiles) { openedFiles.add(file) }
      activeWebView?.post {
        activeWebView?.evaluateJavascript("window.dispatchEvent(new Event('notium:open-file'));", null)
      }
    } catch (e: Exception) {
      Log.w(tag, "Cannot read opened file $uri", e)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    queueOpenedFile(intent)
  }

  // Wry's default back handling only walks WebView history, which this
  // single-page app does not use; back is routed to the web layer instead.
  override val handleBackNavigation: Boolean = false

  private val createDocumentLauncher = registerForActivityResult(
    ActivityResultContracts.CreateDocument("application/json")
  ) { uri -> writePendingExport(uri) }

  private val createImageLauncher = registerForActivityResult(
    ActivityResultContracts.CreateDocument("image/png")
  ) { uri -> writePendingExport(uri) }

  /** Any MIME type: the intent is built per call (see AndroidFileBridge.saveDocument). */
  private val createAnyDocumentLauncher = registerForActivityResult(
    ActivityResultContracts.StartActivityForResult()
  ) { res -> writePendingExport(if (res.resultCode == RESULT_OK) res.data?.data else null) }

  /** Set while the system's "All files access" screen is open; checked on resume. */
  private var awaitingStorageAccess = false

  /** Android 7–10: the runtime storage permission. */
  private val legacyStorageLauncher = registerForActivityResult(
    ActivityResultContracts.RequestMultiplePermissions()
  ) { notifyStorageAccess(hasStorageAccess()) }

  /** Folder picker for the vault; only used to choose, files are then read by path. */
  private val vaultFolderLauncher = registerForActivityResult(
    ActivityResultContracts.OpenDocumentTree()
  ) { uri -> notifyVaultFolder(uri) }

  private fun hasStorageAccess(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
        android.content.pm.PackageManager.PERMISSION_GRANTED
    }

  private fun dispatch(event: String, payload: JSONObject) {
    val json = payload.toString()
    activeWebView?.post {
      activeWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('$event', { detail: $json }));",
        null
      )
    }
  }

  private fun notifyStorageAccess(granted: Boolean) {
    dispatch("notium:android-storage-access", JSONObject().put("granted", granted))
  }

  /**
   * Turns the picked tree into a real path on the phone's shared storage
   * (`primary:Documents/Notium` -> `/storage/emulated/0/Documents/Notium`).
   * SD cards and cloud providers have no usable path here: they are refused.
   */
  private fun notifyVaultFolder(uri: android.net.Uri?) {
    val out = JSONObject()
    if (uri == null) {
      out.put("path", JSONObject.NULL).put("error", "cancelled")
    } else if (uri.authority != "com.android.externalstorage.documents") {
      out.put("path", JSONObject.NULL).put("error", "not_local")
    } else {
      val docId = DocumentsContract.getTreeDocumentId(uri)
      val volume = docId.substringBefore(':')
      val rel = docId.substringAfter(':', "").trim('/')
      if (volume != "primary") {
        out.put("path", JSONObject.NULL).put("error", "not_internal")
      } else {
        @Suppress("DEPRECATION")
        val base = Environment.getExternalStorageDirectory().absolutePath
        out.put("path", if (rel.isEmpty()) base else "$base/$rel")
      }
    }
    dispatch("notium:android-vault-folder", out)
  }

  private fun writePendingExport(uri: android.net.Uri?) {
    val bytes = pendingExportBytes
    pendingExportBytes = null
    if (uri != null && bytes != null) {
      try {
        contentResolver.openOutputStream(uri)?.use { out ->
          out.write(bytes)
          out.flush()
        }
        notifyExportResult(true, uri.lastPathSegment ?: "Archivo guardado")
      } catch (e: Exception) {
        notifyExportResult(false, e.message ?: "Error al escribir archivo")
      }
    } else {
      notifyExportResult(false, "Cancelado por el usuario")
    }
  }

  private fun notifyExportResult(ok: Boolean, message: String) {
    val payload = JSONObject().apply {
      put("ok", ok)
      put("message", message)
    }.toString()
    activeWebView?.post {
      activeWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('notium:android-export-result', { detail: $payload }));",
        null
      )
    }
  }

  private fun notifyPrintFinished() {
    activeWebView?.post {
      activeWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('notium:android-print-finished'));",
        null
      )
    }
  }

  inner class AndroidFileBridge {
    @JavascriptInterface
    fun saveJsonDocument(filename: String, content: String) {
      runOnUiThread {
        pendingExportBytes = content.toByteArray(Charsets.UTF_8)
        createDocumentLauncher.launch(filename)
      }
    }

    /** Saves an exported diagram/formula image (base64 PNG) where the user picks. */
    @JavascriptInterface
    fun saveImageDocument(filename: String, base64: String) {
      val bytes = try {
        android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
      } catch (e: IllegalArgumentException) {
        notifyExportResult(false, "Imagen no válida")
        return
      }
      runOnUiThread {
        pendingExportBytes = bytes
        createImageLauncher.launch(filename)
      }
    }

    /** Saves an exported note (base64 bytes of any type: .md, .pdf, .jpg) where the user picks. */
    @JavascriptInterface
    fun saveDocument(filename: String, mime: String, base64: String) {
      val bytes = try {
        android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
      } catch (e: IllegalArgumentException) {
        notifyExportResult(false, "Archivo no válido")
        return
      }
      runOnUiThread {
        pendingExportBytes = bytes
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = mime.ifBlank { "application/octet-stream" }
          putExtra(Intent.EXTRA_TITLE, filename)
        }
        createAnyDocumentLauncher.launch(intent)
      }
    }

    /**
     * Opens Android's print screen for the page ("Save as PDF"). The WebView does not
     * implement window.print(); the web layer has already switched to its print CSS and
     * waits for `notium:android-print-finished` to switch back.
     */
    @JavascriptInterface
    fun printDocument(jobName: String) {
      runOnUiThread {
        val webView = activeWebView
        if (webView == null) {
          notifyPrintFinished()
          return@runOnUiThread
        }
        val inner = webView.createPrintDocumentAdapter(jobName)
        val adapter = object : android.print.PrintDocumentAdapter() {
          override fun onStart() = inner.onStart()

          override fun onLayout(
            oldAttributes: android.print.PrintAttributes?,
            newAttributes: android.print.PrintAttributes?,
            cancellationSignal: android.os.CancellationSignal?,
            callback: android.print.PrintDocumentAdapter.LayoutResultCallback?,
            extras: Bundle?
          ) = inner.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras)

          override fun onWrite(
            pages: Array<out android.print.PageRange>?,
            destination: android.os.ParcelFileDescriptor?,
            cancellationSignal: android.os.CancellationSignal?,
            callback: android.print.PrintDocumentAdapter.WriteResultCallback?
          ) = inner.onWrite(pages, destination, cancellationSignal, callback)

          override fun onFinish() {
            inner.onFinish()
            notifyPrintFinished()
          }
        }
        try {
          val manager = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
          manager.print(
            jobName,
            adapter,
            android.print.PrintAttributes.Builder()
              .setMediaSize(android.print.PrintAttributes.MediaSize.ISO_A4)
              .build()
          )
        } catch (e: Exception) {
          Log.e(tag, "Print failed", e)
          notifyPrintFinished()
        }
      }
    }

    /** Whether Notium may read and write shared storage (a vault outside the app). */
    @JavascriptInterface
    fun hasStorageAccess(): Boolean = this@MainActivity.hasStorageAccess()

    /**
     * Asks for shared-storage access: the system's "All files access" screen on
     * Android 11+, the storage permission before. Answers with
     * `notium:android-storage-access` {granted}.
     */
    @JavascriptInterface
    fun requestStorageAccess() {
      runOnUiThread {
        if (this@MainActivity.hasStorageAccess()) {
          notifyStorageAccess(true)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          awaitingStorageAccess = true
          try {
            startActivity(
              Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                android.net.Uri.parse("package:$packageName")
              )
            )
          } catch (e: Exception) {
            // Some OEM builds lack the per-app screen; open the general list.
            startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
          }
        } else {
          legacyStorageLauncher.launch(
            arrayOf(
              Manifest.permission.READ_EXTERNAL_STORAGE,
              Manifest.permission.WRITE_EXTERNAL_STORAGE
            )
          )
        }
      }
    }

    /** Opens the system folder picker; answers with `notium:android-vault-folder` {path, error}. */
    @JavascriptInterface
    fun pickVaultFolder() {
      runOnUiThread { vaultFolderLauncher.launch(null) }
    }

    /** Writes edits back to a file opened with write permission; false when it cannot. */
    @JavascriptInterface
    fun writeOpenedFile(uri: String, content: String): Boolean {
      if (synchronized(writableUris) { uri !in writableUris }) return false
      return try {
        contentResolver.openOutputStream(android.net.Uri.parse(uri), "wt")?.use {
          it.write(content.toByteArray(Charsets.UTF_8))
        } != null
      } catch (e: Exception) {
        Log.w(tag, "Cannot write opened file $uri", e)
        false
      }
    }

    /** Markdown files opened with Notium, as a JSON array of {path, uri, name, content, writable}; empties the queue. */
    @JavascriptInterface
    fun takeOpenedFiles(): String = synchronized(openedFiles) {
      val out = JSONArray(openedFiles).toString()
      openedFiles.clear()
      out
    }

    /**
     * Id of the notification whose body tap launched or resumed the app, or Int.MIN_VALUE; read once.
     * The notification plugin's own tap event carries no id and is lost on a cold start.
     */
    @JavascriptInterface
    fun takeNotificationTapId(): Int {
      val i = intent ?: return Int.MIN_VALUE
      // Keys set by tauri-plugin-notification's TauriNotificationManager.
      if (i.getStringExtra("NotificationUserAction") != "tap") return Int.MIN_VALUE
      i.removeExtra("NotificationUserAction")
      return i.getIntExtra("NotificationId", Int.MIN_VALUE)
    }

    /**
     * Paints the window background shown behind the transparent system bars and
     * picks dark or light bar icons to match. Accepts only `#rrggbb`.
     */
    @JavascriptInterface
    fun setSystemBarColor(hex: String) {
      if (!Regex("^#[0-9a-fA-F]{6}$").matches(hex)) return
      val color = Color.parseColor(hex)
      val isLight = ColorUtils.calculateLuminance(color) > 0.5
      runOnUiThread {
        window.setBackgroundDrawable(ColorDrawable(color))
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = isLight
        controller.isAppearanceLightNavigationBars = isLight
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    Log.i(tag, "ANDROID_LIFECYCLE onCreate ts=${System.currentTimeMillis()}")
    // Only enable WebView remote debugging in debuggable builds.
    val isDebuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    WebView.setWebContentsDebuggingEnabled(isDebuggable)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    requestHighestRefreshRate()
    applySystemBarInsets()
    registerBackNavigation()
    queueOpenedFile(intent)
    SyncWorker.schedule(this)
    SyncWorker.watchNetwork(applicationContext)
  }

  /**
   * Back button / back gesture: ask the frontend to close its top-most layer
   * (menu, modal, settings page, drawer, open note). Only when nothing is left
   * to close does the default behaviour (leaving the app) run.
   */
  private fun registerBackNavigation() {
    val callback = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val webView = activeWebView
        if (webView == null) {
          leaveApp()
          return
        }
        webView.evaluateJavascript(
          "(function(){try{return !!(window.__notiumHandleBack&&window.__notiumHandleBack());}catch(e){return false;}})()"
        ) { handled -> if (handled != "true") leaveApp() }
      }

      private fun leaveApp() {
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        isEnabled = true
      }
    }
    onBackPressedDispatcher.addCallback(this, callback)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    activeWebView = webView
    webView.addJavascriptInterface(AndroidFileBridge(), "NotiumAndroid")
    // Android 15+ (API 35) frame-rate hint: request the highest refresh rate
    // for the view that actually renders the editor surface.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      webView.setRequestedFrameRate(targetRefreshRate)
      Log.i(
        tag,
        "ANDROID_DISPLAY webView.requestedFrameRate=${webView.requestedFrameRate} target=$targetRefreshRate",
      )
    }
  }

  override fun onResume() {
    super.onResume()
    Log.i(tag, "ANDROID_LIFECYCLE onResume ts=${System.currentTimeMillis()}")
    // OEMs can reset the preferred mode across resume; re-assert it cheaply.
    requestHighestRefreshRate()
    if (awaitingStorageAccess) {
      awaitingStorageAccess = false
      notifyStorageAccess(hasStorageAccess())
    }
  }

  override fun onPause() {
    Log.i(tag, "ANDROID_LIFECYCLE onPause ts=${System.currentTimeMillis()}")
    super.onPause()
  }

  @Suppress("DEPRECATION")
  private fun requestHighestRefreshRate() {
    val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      display
    } else {
      windowManager.defaultDisplay
    }
    val modes = display?.supportedModes
    if (modes == null || modes.isEmpty()) {
      Log.w(tag, "ANDROID_DISPLAY no supported display modes reported")
      return
    }

    val current = display.mode
    val highRefresh = modes.filter { it.refreshRate >= 119f }
    val sameResolution = highRefresh.filter {
      it.physicalWidth == current.physicalWidth && it.physicalHeight == current.physicalHeight
    }
    val best = (sameResolution.ifEmpty { highRefresh }.ifEmpty { modes.toList() })
      .maxByOrNull { it.refreshRate } ?: return

    targetRefreshRate = best.refreshRate
    val attrs = window.attributes
    if (attrs.preferredDisplayModeId != best.modeId ||
      attrs.preferredRefreshRate != best.refreshRate
    ) {
      attrs.preferredDisplayModeId = best.modeId
      attrs.preferredRefreshRate = best.refreshRate
      window.attributes = attrs
      Log.i(
        tag,
        "ANDROID_DISPLAY preferredDisplayModeId=${best.modeId} fps=${best.refreshRate} " +
          "resolution=${best.physicalWidth}x${best.physicalHeight}",
      )
    }
  }

  /**
   * Apply system-bar + IME insets to the content container so the WebView
   * layout viewport (and therefore `window.innerHeight` / `100vh` in the
   * frontend) stays clear of the status bar, camera cutout, navigation bar and
   * the on-screen keyboard:
   *   - top       = status bar top inset (Android 15/16 edge-to-edge)
   *   - bottom    = max(navigation bar, IME) bottom inset (keyboard over nav bar)
   *   - left/right = system bar side insets (landscape cutouts)
   * On Android 15+ `adjustResize` is a no-op so the IME inset is required; on
   * older releases `adjustResize` already shrinks the window, in which case the
   * IME inset reports 0 and we simply fall back to the navigation bar inset.
   */
  private fun applySystemBarInsets() {
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val top = bars.top
      val bottom = maxOf(bars.bottom, ime.bottom)
      val left = bars.left
      val right = bars.right
      if (view.paddingTop != top || view.paddingBottom != bottom ||
        view.paddingLeft != left || view.paddingRight != right
      ) {
        view.setPadding(left, top, right, bottom)
        Log.i(
          tag,
          "ANDROID_INSETS top=$top bottom=$bottom left=$left right=$right " +
            "imeVisible=${insets.isVisible(WindowInsetsCompat.Type.ime())}",
        )
      }
      insets
    }
    ViewCompat.requestApplyInsets(content)
  }
}
