package nl.aiden.streambox

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject

/**
 * StreamBox voor Android TV.
 * De schermen zijn dezelfde HTML/JS als de Samsung-versie (in een doorzichtige WebView),
 * de video speelt via ExoPlayer in een laag daaronder.
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class MainActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var playerView: PlayerView
    private var player: ExoPlayer? = null
    private val main = Handler(Looper.getMainLooper())

    // waarden die de JS-brug (andere thread) direct opvraagt
    @Volatile private var editing = false
    @Volatile private var durationMs = 0L
    @Volatile private var tracksJson = "[]"
    @Volatile private var currentJson = "[]"
    @Volatile private var stateName = "NONE"

    private var prepared = false
    private var buffering = false

    private val ticker = object : Runnable {
        override fun run() {
            val p = player
            if (p != null && p.isPlaying) js("window.__av&&__av('oncurrentplaytime',${p.currentPosition})")
            main.postDelayed(this, 500)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.BLACK)

        playerView = PlayerView(this).apply {
            useController = false
            visibility = View.GONE
            isFocusable = false
            setShutterBackgroundColor(Color.BLACK)
            subtitleView?.visibility = View.GONE   // ondertitels tekent de app zelf
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
        web = WebView(this)

        val full = ViewGroup.LayoutParams.MATCH_PARENT
        root.addView(playerView, FrameLayout.LayoutParams(full, full))
        root.addView(web, FrameLayout.LayoutParams(full, full))
        setContentView(root)

        setupWeb()
        main.post(ticker)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWeb() {
        web.setBackgroundColor(Color.TRANSPARENT)
        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = true
        @Suppress("DEPRECATION")
        s.allowFileAccessFromFileURLs = true
        @Suppress("DEPRECATION")
        s.allowUniversalAccessFromFileURLs = true   // nodig om de IPTV-server vanuit de app te bevragen
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        s.setSupportZoom(false)
        s.builtInZoomControls = false
        s.displayZoomControls = false
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        web.webViewClient = WebViewClient()
        web.webChromeClient = WebChromeClient()
        web.addJavascriptInterface(Bridge(), "AndroidBridge")
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.loadUrl("file:///android_asset/web/index.html")
        web.requestFocus()
    }

    private fun js(code: String) {
        if (Looper.myLooper() == Looper.getMainLooper()) web.evaluateJavascript(code, null)
        else main.post { web.evaluateJavascript(code, null) }
    }

    private fun ui(block: () -> Unit) {
        main.post(block)
    }

    /* ------------------------------------------------------------------ speler */

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            val p = player ?: return
            when (playbackState) {
                Player.STATE_BUFFERING -> {
                    buffering = true
                    if (prepared) js("__av('onbufferingstart')")
                }
                Player.STATE_READY -> {
                    durationMs = if (p.duration == C.TIME_UNSET || p.isCurrentMediaItemLive) 0L else p.duration
                    updateTracks(p.currentTracks)
                    if (!prepared) {
                        prepared = true
                        js("__av('prepared')")
                    } else if (buffering) {
                        js("__av('onbufferingcomplete')")
                    }
                    buffering = false
                }
                Player.STATE_ENDED -> js("__av('onstreamcompleted')")
                else -> {}
            }
            updateState()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            updateState()
        }

        override fun onPlayerError(error: PlaybackException) {
            val msg = JSONObject.quote(error.errorCodeName + (error.message?.let { ": $it" } ?: ""))
            if (!prepared) js("__av('prepareError',$msg)") else js("__av('onerror',$msg)")
        }

        override fun onTracksChanged(tracks: Tracks) {
            updateTracks(tracks)
        }

        override fun onCues(cueGroup: CueGroup) {
            val text = cueGroup.cues.mapNotNull { it.text?.toString() }.joinToString("\n")
            js("__av('onsubtitlechange',60000,${JSONObject.quote(text)})")
        }
    }

    private fun ensurePlayer(): ExoPlayer {
        player?.let { return it }
        val http = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setUserAgent("StreamBox/1.2 (Linux; Android TV)")
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(30000)
        val dataSource = DefaultDataSource.Factory(this, http)
        val p = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSource))
            .build()
        p.addListener(listener)
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            .build()
        playerView.player = p
        player = p
        return p
    }

    private fun openUrl(url: String) {
        val p = ensurePlayer()
        prepared = false
        buffering = false
        durationMs = 0L
        tracksJson = "[]"
        currentJson = "[]"
        p.stop()
        p.clearMediaItems()
        p.setMediaItem(MediaItem.fromUri(url))
        p.playWhenReady = false
        playerView.visibility = View.VISIBLE
        stateName = "IDLE"
    }

    private fun closePlayer() {
        player?.let {
            it.stop()
            it.clearMediaItems()
        }
        playerView.visibility = View.GONE
        prepared = false
        stateName = "NONE"
    }

    private fun updateState() {
        val p = player ?: return
        stateName = when {
            p.isPlaying -> "PLAYING"
            p.playbackState == Player.STATE_READY -> "PAUSED"
            p.playbackState == Player.STATE_BUFFERING -> "PLAYING"
            else -> "IDLE"
        }
    }

    private fun shortCodec(mime: String?): String = when {
        mime == null -> ""
        mime.contains("subrip") -> "SRT"
        mime.contains("ssa") -> "ASS"
        mime.contains("pgs") -> "PGS"
        mime.contains("vtt") -> "VTT"
        mime.contains("ttml") -> "TTML"
        mime.contains("dvb") -> "DVB"
        mime.contains("cea") -> "CC"
        else -> ""
    }

    private fun updateTracks(tracks: Tracks) {
        val all = JSONArray()
        val cur = JSONArray()
        tracks.groups.forEachIndexed { g, group ->
            val type = when (group.type) {
                C.TRACK_TYPE_AUDIO -> "AUDIO"
                C.TRACK_TYPE_TEXT -> "TEXT"
                C.TRACK_TYPE_VIDEO -> "VIDEO"
                else -> return@forEachIndexed
            }
            for (i in 0 until group.length) {
                val f = group.getTrackFormat(i)
                val extra = JSONObject()
                    .put("language", f.language ?: "")
                    .put("label", f.label ?: "")
                if (type == "TEXT") extra.put("fourCC", shortCodec(f.sampleMimeType))
                val o = JSONObject()
                    .put("index", g * 1000 + i)
                    .put("type", type)
                    .put("extra_info", extra.toString())
                all.put(o)
                if (group.isTrackSelected(i)) cur.put(o)
            }
        }
        tracksJson = all.toString()
        currentJson = cur.toString()
    }

    private fun selectTrack(type: String, index: Int) {
        val p = player ?: return
        val g = index / 1000
        val i = index % 1000
        val groups = p.currentTracks.groups
        if (g < 0 || g >= groups.size) return
        val group = groups[g]
        if (i < 0 || i >= group.length) return
        val b = p.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, i))
        if (type == "TEXT") b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
        p.trackSelectionParameters = b.build()
    }

    private fun setTextEnabled(on: Boolean) {
        val p = player ?: return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !on)
            .build()
    }

    private fun setDisplay(mode: String) {
        playerView.resizeMode = when {
            mode.contains("CROPPED") -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            mode.contains("FULL_SCREEN") -> AspectRatioFrameLayout.RESIZE_MODE_FILL
            else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
    }

    private fun keyboard(show: Boolean) {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        if (show) {
            web.requestFocus()
            imm.showSoftInput(web, InputMethodManager.SHOW_IMPLICIT)
        } else {
            imm.hideSoftInputFromWindow(web.windowToken, 0)
        }
    }

    /* ------------------------------------------------------------------ brug naar JS */

    inner class Bridge {
        @JavascriptInterface fun avOpen(url: String) = ui { openUrl(url) }
        @JavascriptInterface fun avPrepare() = ui { player?.prepare() }
        @JavascriptInterface fun avPlay() = ui { player?.play() }
        @JavascriptInterface fun avPause() = ui { player?.pause() }
        @JavascriptInterface fun avStop() = ui { player?.stop() }
        @JavascriptInterface fun avClose() = ui { closePlayer() }
        @JavascriptInterface fun avSeek(ms: Long) = ui { player?.seekTo(ms.coerceAtLeast(0L)) }
        @JavascriptInterface fun avJump(ms: Long) = ui {
            player?.let { it.seekTo((it.currentPosition + ms).coerceAtLeast(0L)) }
        }
        @JavascriptInterface fun avDuration(): Long = durationMs
        @JavascriptInterface fun avState(): String = stateName
        @JavascriptInterface fun avTracks(): String = tracksJson
        @JavascriptInterface fun avCurrentTracks(): String = currentJson
        @JavascriptInterface fun avSelectTrack(type: String, index: Int) = ui { selectTrack(type, index) }
        @JavascriptInterface fun avSubtitles(on: Boolean) = ui { setTextEnabled(on) }
        @JavascriptInterface fun avDisplay(mode: String) = ui { setDisplay(mode) }
        @JavascriptInterface fun setEditing(on: Boolean) {
            // niet meer gebruikt: de app heeft een eigen schermtoetsenbord
            editing = false
            ui { keyboard(false) }
        }
        @JavascriptInterface fun exitApp() = ui { finish() }
    }

    /* ------------------------------------------------------------------ afstandsbediening */

    private fun mapKey(k: Int): Int? = when (k) {
        KeyEvent.KEYCODE_DPAD_LEFT -> 37
        KeyEvent.KEYCODE_DPAD_UP -> 38
        KeyEvent.KEYCODE_DPAD_RIGHT -> 39
        KeyEvent.KEYCODE_DPAD_DOWN -> 40
        KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> 13
        KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> 10009
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> 10252
        KeyEvent.KEYCODE_MEDIA_PLAY -> 415
        KeyEvent.KEYCODE_MEDIA_PAUSE -> 19
        KeyEvent.KEYCODE_MEDIA_STOP -> 413
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> 417
        KeyEvent.KEYCODE_MEDIA_REWIND -> 412
        KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_MEDIA_PREVIOUS -> 427
        KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN, KeyEvent.KEYCODE_MEDIA_NEXT -> 428
        KeyEvent.KEYCODE_PROG_RED -> 403
        KeyEvent.KEYCODE_PROG_GREEN -> 404
        KeyEvent.KEYCODE_PROG_YELLOW -> 405
        KeyEvent.KEYCODE_PROG_BLUE -> 406
        KeyEvent.KEYCODE_INFO -> 457
        KeyEvent.KEYCODE_GUIDE -> 458
        else -> null
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = mapKey(event.keyCode) ?: return super.dispatchKeyEvent(event)
        // tijdens typen: pijltjes en OK naar het invoerveld laten gaan
        if (editing && code != 10009 && (code in 37..40 || code == 13)) return super.dispatchKeyEvent(event)
        when (event.action) {
            KeyEvent.ACTION_DOWN -> js("window.__key&&__key($code,'keydown')")
            KeyEvent.ACTION_UP -> js("window.__key&&__key($code,'keyup')")
        }
        return true
    }

    /* ------------------------------------------------------------------ levenscyclus */

    override fun onPause() {
        super.onPause()
        player?.pause()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        player?.release()
        player = null
        web.destroy()
        super.onDestroy()
    }
}
