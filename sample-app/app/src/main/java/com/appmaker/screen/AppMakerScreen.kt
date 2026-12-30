package com.appmaker.screen

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.LruCache
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.MediaController
import android.widget.ScrollView
import android.widget.TextView
import android.widget.VideoView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * One screen that shows an image, a web page, a PDF, a video or text.
 * What it shows comes from assets/app_maker/content.json, which App Maker writes for every app.
 *
 * Views:    setContentView(AppMakerScreen(this))
 * Compose:  AndroidView(factory = { AppMakerScreen(it) }, modifier = Modifier.fillMaxSize())
 *
 * Uses only the Android SDK, so it needs no extra dependencies. Works from Android 5.0 (API 21).
 */
class AppMakerScreen(context: Context) : FrameLayout(context) {

    private var worker: ExecutorService? = null
    private var pdf: PdfRenderer? = null
    private var web: WebView? = null
    private var backCallback: Any? = null

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        worker = Executors.newSingleThreadExecutor()
        val content = runCatching {
            JSONObject(context.assets.open("$FOLDER/content.json").bufferedReader().use { it.readText() })
        }.getOrDefault(JSONObject())

        val background = color(content, "background", Color.WHITE)
        setBackgroundColor(background)
        when (content.optString("type")) {
            "image" -> showImage(content)
            "web" -> showWeb(content.optString("url"))
            "pdf" -> showPdf(content.optString("file"))
            "video" -> showVideo(content)
            else -> showText(content, background)
        }
    }

    override fun onDetachedFromWindow() {
        trackBack(false)
        web?.destroy()
        web = null
        removeAllViews()
        val open = pdf
        pdf = null
        worker?.execute { runCatching { open?.close() } }
        worker?.shutdown()
        worker = null
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility == View.VISIBLE) web?.onResume() else web?.onPause()
    }

    // Image

    private fun showImage(content: JSONObject) {
        val path = "$FOLDER/${content.optString("file")}"
        val screen = resources.displayMetrics
        val target = maxOf(screen.widthPixels, screen.heightPixels)
        val view = ImageView(context)
        view.scaleType =
            if (content.optString("fit") == "fill") ImageView.ScaleType.CENTER_CROP else ImageView.ScaleType.FIT_CENTER
        addView(view, fill())
        inBackground({
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            context.assets.open(path).use { BitmapFactory.decodeStream(it, null, bounds) }
            val options = BitmapFactory.Options()
            options.inSampleSize = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / (options.inSampleSize * 2) >= target) options.inSampleSize *= 2
            context.assets.open(path).use { BitmapFactory.decodeStream(it, null, options) }!!
        }) { bitmap ->
            if (bitmap != null) view.setImageBitmap(bitmap) else showMessage("This picture could not be opened.")
        }
    }

    // Web page

    private fun showWeb(url: String) {
        val view = WebView(context)
        web = view
        fitsSystemWindows = true
        view.settings.javaScriptEnabled = true
        view.settings.domStorageEnabled = true
        view.settings.loadWithOverviewMode = true
        view.settings.useWideViewPort = true
        view.webChromeClient = WebChromeClient()
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme
                if (scheme == "http" || scheme == "https") return false
                openOutside(request.url)
                return true
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                trackBack(view.canGoBack())
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showOffline(view)
            }
        }
        view.setDownloadListener { link, _, _, _, _ -> openOutside(Uri.parse(link)) }
        view.setOnKeyListener { _, key, event ->
            if (key == KeyEvent.KEYCODE_BACK && view.canGoBack()) {
                if (event.action == KeyEvent.ACTION_UP) view.goBack()
                true
            } else false
        }
        addView(view, fill())
        view.loadUrl(url)
        view.requestFocus()
    }

    private fun showOffline(view: WebView) {
        if (childCount > 1) return
        view.visibility = View.INVISIBLE
        val message = messageView("This page could not be opened.\nCheck your internet connection, then tap to try again.")
        message.setOnClickListener {
            removeView(message)
            view.visibility = View.VISIBLE
            view.reload()
        }
        addView(message, fill())
    }

    private fun openOutside(uri: Uri) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** Android 13+ apps that use the new back gesture do not send KEYCODE_BACK, so register for it too. */
    private fun trackBack(on: Boolean) {
        if (Build.VERSION.SDK_INT < 33) return
        val dispatcher = findOnBackInvokedDispatcher() ?: return
        val current = backCallback as OnBackInvokedCallback?
        if (on && current == null) {
            val callback = OnBackInvokedCallback { web?.goBack() }
            dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback)
            backCallback = callback
        } else if (!on && current != null) {
            dispatcher.unregisterOnBackInvokedCallback(current)
            backCallback = null
        }
    }

    // PDF

    private fun showPdf(name: String) {
        fitsSystemWindows = true
        val list = ListView(context)
        list.divider = ColorDrawable(Color.LTGRAY)
        list.dividerHeight = dp(8)
        list.selector = ColorDrawable(Color.TRANSPARENT)
        addView(list, fill())
        inBackground({
            val document = PdfRenderer(ParcelFileDescriptor.open(copyOut(name), ParcelFileDescriptor.MODE_READ_ONLY))
            val ratios = FloatArray(document.pageCount) { index ->
                document.openPage(index).use { page -> page.height.toFloat() / page.width }
            }
            document to ratios
        }) { opened ->
            if (opened == null) {
                showMessage("This PDF could not be opened.")
            } else {
                pdf = opened.first
                list.adapter = PdfPages(opened.first, opened.second)
            }
        }
    }

    private inner class PdfPages(private val document: PdfRenderer, private val ratios: FloatArray) : BaseAdapter() {
        private val cache = object : LruCache<Int, Bitmap>((Runtime.getRuntime().maxMemory() / 6).toInt()) {
            override fun sizeOf(key: Int, value: Bitmap) = value.byteCount
        }

        override fun getCount() = ratios.size
        override fun getItem(position: Int) = position
        override fun getItemId(position: Int) = position.toLong()
        override fun areAllItemsEnabled() = false
        override fun isEnabled(position: Int) = false

        override fun getView(position: Int, recycled: View?, parent: ViewGroup): View {
            val view = recycled as ImageView? ?: ImageView(context).apply { setBackgroundColor(Color.WHITE) }
            val width = if (parent.width > 0) parent.width else resources.displayMetrics.widthPixels
            val height = (width * ratios[position]).toInt().coerceAtLeast(1)
            view.layoutParams = android.widget.AbsListView.LayoutParams(width, height)
            view.tag = position
            val ready = cache.get(position)
            view.setImageBitmap(ready)
            if (ready == null) {
                inBackground({
                    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                    bitmap.eraseColor(Color.WHITE)
                    document.openPage(position).use { it.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY) }
                    bitmap
                }) { bitmap ->
                    if (bitmap != null) {
                        cache.put(position, bitmap)
                        if (view.tag == position) view.setImageBitmap(bitmap)
                    }
                }
            }
            return view
        }
    }

    // Video

    private fun showVideo(content: JSONObject) {
        val view = VideoView(context)
        addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        val controls = MediaController(context)
        controls.setAnchorView(view)
        view.setMediaController(controls)
        view.setOnPreparedListener { it.isLooping = content.optBoolean("loop", false) }
        view.setOnErrorListener { _, _, _ ->
            showMessage("This video could not be played.")
            true
        }
        val url = content.optString("url")
        if (url.isNotEmpty()) {
            view.setVideoURI(Uri.parse(url))
            view.start()
            return
        }
        inBackground({ copyOut(content.optString("file")) }) { file ->
            if (file == null) {
                showMessage("This video could not be opened.")
            } else {
                view.setVideoPath(file.path)
                view.start()
            }
        }
    }

    // Text

    private fun showText(content: JSONObject, background: Int) {
        fitsSystemWindows = true
        val ink = color(content, "color", if (isDark(background)) Color.WHITE else Color.rgb(28, 28, 30))
        val column = LinearLayout(context)
        column.orientation = LinearLayout.VERTICAL
        column.gravity = Gravity.CENTER
        column.setPadding(dp(24), dp(32), dp(24), dp(32))
        fun line(text: String, size: Float, bold: Boolean) {
            if (text.isBlank()) return
            val view = TextView(context)
            view.text = text
            view.textSize = size
            view.setTextColor(ink)
            view.gravity = Gravity.CENTER
            view.setLineSpacing(0f, 1.2f)
            if (bold) view.setTypeface(view.typeface, android.graphics.Typeface.BOLD)
            view.setPadding(0, 0, 0, dp(12))
            column.addView(view)
        }
        line(content.optString("title"), 28f, true)
        line(content.optString("body"), 18f, false)
        val scroll = ScrollView(context)
        scroll.isFillViewport = true
        scroll.addView(column, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        addView(scroll, fill())
    }

    // Shared helpers

    private fun showMessage(text: String) {
        removeAllViews()
        addView(messageView(text), fill())
    }

    private fun messageView(text: String) = TextView(context).apply {
        this.text = text
        textSize = 18f
        gravity = Gravity.CENTER
        setTextColor(Color.rgb(28, 28, 30))
        setBackgroundColor(Color.WHITE)
        setPadding(dp(24), dp(24), dp(24), dp(24))
    }

    /** Runs [work] off the main thread, then [done] on it with the result, or null if the work failed. */
    private fun <T : Any> inBackground(work: () -> T, done: (T?) -> Unit) {
        val runner = worker ?: return
        runner.execute {
            val result = runCatching(work).getOrNull()
            post { if (worker === runner) done(result) }
        }
    }

    /** PDFs and videos have to be real files, so copy them out of the app once per installed version. */
    private fun copyOut(name: String): File {
        val installed = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        val folder = File(context.cacheDir, FOLDER)
        val file = File(folder, "$installed-$name")
        if (file.exists()) return file
        folder.deleteRecursively()
        folder.mkdirs()
        val partial = File(folder, "partial")
        context.assets.open("$FOLDER/$name").use { input -> partial.outputStream().use { input.copyTo(it) } }
        check(partial.renameTo(file))
        return file
    }

    private fun color(content: JSONObject, key: String, fallback: Int) =
        runCatching { Color.parseColor(content.getString(key)) }.getOrDefault(fallback)

    private fun isDark(color: Int) =
        Color.red(color) * 0.299 + Color.green(color) * 0.587 + Color.blue(color) * 0.114 < 140

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private fun fill() = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)

    private companion object {
        const val FOLDER = "app_maker"
    }
}
