package com.huddle.server

import android.content.Context
import android.media.MediaMetadataRetriever
import android.os.SystemClock
import android.util.Log
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoWSD
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.Timer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.concurrent.fixedRateTimer

private const val PORT = 8080
private const val TAG = "HuddleServer"
private const val SOCKET_TIMEOUT_MS = 30000
/** Gives every guest time to receive the state and schedule the same start. */
private const val START_LEAD_MS = 2000.0
private const val MAX_NAME_LENGTH = 20
private const val MAX_HOST_TRIM_MS = 300.0
private const val HISTORY_LIMIT = 50
/** Past this point Previous restarts the song instead of going back. */
private const val RESTART_AFTER_MS = 3000.0
private val VIBE_MODES = setOf("lights", "torch", "nowplaying")
/** Removes guests whose phones vanished without closing the connection. */
private const val GUEST_SILENCE_LIMIT_MS = 15000.0
private const val CLICK_TRACK = "Sync test clicks.wav"
private val AUDIO_TYPES = mapOf(
  "mp3" to "audio/mpeg",
  "m4a" to "audio/mp4",
  "aac" to "audio/aac",
  "wav" to "audio/wav",
  "flac" to "audio/flac",
  "ogg" to "audio/ogg",
)
/** About 0.4 s of audio; anything older would arrive too late for the guest to play. */
private const val MAX_QUEUED_LIVE_PACKETS = 4
private val STATIC_FILES = mapOf(
  "/" to Pair("web/guest.html", "text/html; charset=utf-8"),
  "/host" to Pair("web/host.html", "text/html; charset=utf-8"),
  "/style.css" to Pair("web/style.css", "text/css; charset=utf-8"),
  "/build/guest.js" to Pair("web/guest.js", "text/javascript; charset=utf-8"),
  "/build/host.js" to Pair("web/host.js", "text/javascript; charset=utf-8"),
  "/backdrop.png" to Pair("web/backdrop.png", "image/png"),
  "/fonts/sans-400.woff2" to Pair("web/sans-400.woff2", "font/woff2"),
  "/fonts/sans-500.woff2" to Pair("web/sans-500.woff2", "font/woff2"),
  "/fonts/sans-600.woff2" to Pair("web/sans-600.woff2", "font/woff2"),
  "/fonts/serif-italic.woff2" to Pair("web/serif-italic.woff2", "font/woff2")
)

private data class Guest(val id: Int, val name: String, val device: String)

/** The Android twin of server/index.ts: serves the same pages and speaks the same protocol. */
class HuddleServer(private val context: Context) : NanoWSD(PORT) {
  private val musicDir = File(context.filesDir, "music").apply { mkdirs() }
  private val debugDir = File(context.filesDir, "debug").apply { mkdirs() }
  private val lock = Any()
  private val peers = LinkedHashSet<Peer>()
  private val guests = LinkedHashMap<Peer, Guest>()
  private val queue = ArrayList<String>()
  /** Songs played before the current one, oldest first (see shared/playlist.ts). */
  private val history = ArrayList<String>()
  private var track: String? = null
  private var playing = false
  private var startAt = 0.0
  private var position = 0.0
  private var live = false
  private var liveSilent = false
  private var volume = 1.0
  private var calibratingGuest: Int? = null
  private var calibrationActive = false
  /** Extra delay (ms) for the host's own copy of shared audio, set by ear. */
  @Volatile var hostTrimMs = 0.0
    private set
  private var vibe = "nowplaying"
  private var nextGuestId = 1
  private var watchdog: Timer? = null

  fun launch() {
    val clickTrack = File(musicDir, CLICK_TRACK)
    if (!clickTrack.exists()) {
      context.assets.open("web/$CLICK_TRACK").use { input -> clickTrack.outputStream().use { input.copyTo(it) } }
    }
    track = listTracks().firstOrNull()
    current = this
    start(SOCKET_TIMEOUT_MS, false)
    watchdog = fixedRateTimer(TAG, true, 5000L, 5000L) { dropSilentGuests() }
  }

  fun shutDown() {
    watchdog?.cancel()
    current = null
    stop()
  }

  fun guestUrl(): String = "http://${lanAddress() ?: "localhost"}:$PORT/"

  /** Hotspot interfaces come first, because guests on a hotspot can only reach that address. */
  private fun lanAddress(): String? {
    val addresses = NetworkInterface.getNetworkInterfaces().toList()
      .filter { it.isUp && !it.isLoopback }
      .sortedBy { if (it.name.startsWith("ap") || it.name.startsWith("swlan")) 0 else if (it.name.startsWith("wlan")) 1 else 2 }
      .flatMap { it.inetAddresses.toList() }
      .filterIsInstance<Inet4Address>()
      .filter { it.isSiteLocalAddress }
    return addresses.firstOrNull()?.hostAddress
  }

  fun now() = SystemClock.elapsedRealtimeNanos() / 1_000_000.0

  private fun listTracks(): List<String> =
    (musicDir.list() ?: emptyArray())
      .filter { it.substringAfterLast('.').lowercase() in AUDIO_TYPES }
      .sortedWith(String.CASE_INSENSITIVE_ORDER)

  private fun isLoopback(address: String?) =
    address == "127.0.0.1" || address == "::1" || address == "::ffff:127.0.0.1"

  override fun openWebSocket(handshake: IHTTPSession): WebSocket {
    val headers = handshake.headers
    val canHost = isLoopback(handshake.remoteIpAddress) && headers["origin"] == "http://${headers["host"]}"
    return Peer(handshake, canHost)
  }

  override fun serveHttp(session: IHTTPSession): Response {
    val path = session.uri
    return try {
      when {
        session.method == Method.POST && path == "/api/upload" -> handleUpload(session)
        session.method == Method.POST && path == "/api/calibration-recording" -> handleRecording(session)
        session.method != Method.GET -> text(Response.Status.METHOD_NOT_ALLOWED, "Method not allowed")
        path == "/api/info" -> handleInfo()
        path == "/api/art" -> handleArt(session.parameters["name"]?.firstOrNull() ?: "")
        path == "/api/track-size" -> handleTrackSize(session.parameters["name"]?.firstOrNull() ?: "")
        path.startsWith("/audio/") -> handleAudio(path.removePrefix("/audio/"))
        path == "/host" && !isLoopback(session.remoteIpAddress) ->
          text(Response.Status.FORBIDDEN, "Open the host page in the Huddle app.")
        else -> handleStatic(path)
      }
    } catch (error: IOException) {
      Log.e(TAG, "Request failed", error)
      text(Response.Status.INTERNAL_ERROR, "Request failed")
    }
  }

  private fun text(status: Response.Status, body: String) =
    NanoHTTPD.newFixedLengthResponse(status, "text/plain; charset=utf-8", body)

  private fun handleStatic(path: String): Response {
    val (asset, type) = STATIC_FILES[path] ?: return text(Response.Status.NOT_FOUND, "Not found")
    val bytes = context.assets.open(asset).use { it.readBytes() }
    return NanoHTTPD.newFixedLengthResponse(Response.Status.OK, type, bytes.inputStream(), bytes.size.toLong())
  }

  private fun handleAudio(name: String): Response {
    if (name !in listTracks()) return text(Response.Status.NOT_FOUND, "Not found")
    val file = File(musicDir, name)
    val type = AUDIO_TYPES.getValue(name.substringAfterLast('.').lowercase())
    return NanoHTTPD.newFixedLengthResponse(Response.Status.OK, type, file.inputStream(), file.length())
  }

  /** Embedded cover art per song; an empty array means the file has none. */
  private val artwork = ConcurrentHashMap<String, ByteArray>()

  private fun handleArt(name: String): Response {
    if (name !in listTracks()) return text(Response.Status.NOT_FOUND, "Not found")
    val picture = artwork.getOrPut(name) {
      val retriever = MediaMetadataRetriever()
      try {
        retriever.setDataSource(File(musicDir, name).path)
        retriever.embeddedPicture ?: ByteArray(0)
      } catch (error: RuntimeException) {
        ByteArray(0)
      } finally {
        retriever.release()
      }
    }
    if (picture.isEmpty()) return text(Response.Status.NOT_FOUND, "No artwork")
    val type = if (picture.size > 3 && picture[1] == 0x50.toByte() && picture[2] == 0x4E.toByte()) "image/png" else "image/jpeg"
    return NanoHTTPD.newFixedLengthResponse(Response.Status.OK, type, picture.inputStream(), picture.size.toLong())
      .apply { addHeader("Cache-Control", "max-age=3600") }
  }

  /** Lets the host page show each song's bitrate without downloading it. */
  private fun handleTrackSize(name: String): Response {
    if (name !in listTracks()) return text(Response.Status.NOT_FOUND, "Not found")
    val body = JSONObject().put("size", File(musicDir, name).length()).toString()
    return NanoHTTPD.newFixedLengthResponse(Response.Status.OK, "application/json", body)
  }

  private fun handleInfo(): Response {
    val url = guestUrl()
    val body = JSONObject().put("url", url).put("qr", qrSvg(url)).toString()
    return NanoHTTPD.newFixedLengthResponse(Response.Status.OK, "application/json", body)
  }

  private fun qrSvg(content: String): String {
    val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 0, 0)
    val path = StringBuilder()
    for (y in 0 until matrix.height) {
      for (x in 0 until matrix.width) {
        if (matrix.get(x, y)) path.append("M$x ${y}h1v1h-1z")
      }
    }
    return "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ${matrix.width} ${matrix.height}\">" +
      "<path d=\"$path\"/></svg>"
  }

  private fun canUpload(session: IHTTPSession) =
    // The custom header forces a CORS preflight, so other websites can't post here.
    isLoopback(session.remoteIpAddress) && session.headers["x-huddle-upload"] != null

  private fun handleUpload(session: IHTTPSession): Response {
    val name = File(session.parameters["name"]?.firstOrNull() ?: "").name
    if (!canUpload(session)) return text(Response.Status.FORBIDDEN, "Host only")
    if (name.substringAfterLast('.').lowercase() !in AUDIO_TYPES) {
      return text(Response.Status.UNSUPPORTED_MEDIA_TYPE, "Use an MP3, M4A or WAV file")
    }
    saveBody(session, File(musicDir, name))
    artwork.remove(name)
    broadcast(tracksMessage())
    return text(Response.Status.CREATED, "Added")
  }

  private fun handleRecording(session: IHTTPSession): Response {
    if (!canUpload(session)) return text(Response.Status.FORBIDDEN, "Host only")
    val rate = session.parameters["rate"]?.firstOrNull()?.toIntOrNull() ?: 0
    saveBody(session, File(debugDir, "calibration-$rate.f32"))
    return text(Response.Status.CREATED, "Saved")
  }

  private fun saveBody(session: IHTTPSession, target: File) {
    var remaining = session.headers["content-length"]?.toLongOrNull() ?: 0L
    val buffer = ByteArray(64 * 1024)
    target.outputStream().use { output ->
      while (remaining > 0) {
        val read = session.inputStream.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
        if (read < 0) break
        output.write(buffer, 0, read)
        remaining -= read
      }
    }
  }

  private fun tracksMessage() = JSONObject()
    .put("type", "tracks")
    .put("tracks", JSONArray(listTracks()))
    .toString()

  private fun stateMessage(): String {
    val guestList = JSONArray()
    guests.values.forEach {
      guestList.put(JSONObject().put("id", it.id).put("name", it.name).put("device", it.device))
    }
    val state = JSONObject()
      .put("track", track ?: JSONObject.NULL)
      .put("playing", playing)
      .put("startAt", startAt)
      .put("position", position)
      .put("live", live)
      .put("liveSilent", liveSilent)
      .put("guests", guests.size)
      .put("guestList", guestList)
      .put("queue", JSONArray(queue))
      .put("history", JSONArray(history))
      .put("volume", volume)
      .put("hostTrim", hostTrimMs)
      .put("vibe", vibe)
      .put(
        "calibration",
        JSONObject().put("active", calibrationActive).put("guestId", calibratingGuest ?: JSONObject.NULL),
      )
    return JSONObject().put("type", "state").put("state", state).toString()
  }

  private fun broadcast(message: String) {
    val targets = synchronized(lock) { peers.toList() }
    targets.forEach { it.sendQuietly(message) }
  }

  private fun publishState() {
    broadcast(synchronized(lock) { stateMessage() })
  }

  fun setLive(enabled: Boolean) {
    synchronized(lock) {
      live = enabled
      liveSilent = false
      if (enabled && playing) pausedAt(maxOf(0.0, now() - startAt))
    }
    publishState()
  }

  fun setLiveSilent(silent: Boolean) {
    val changed = synchronized(lock) {
      (liveSilent != silent).also { liveSilent = silent }
    }
    if (changed) publishState()
  }

  /** The host hears the source app directly, so its own page is skipped to avoid an echo. */
  fun sendLiveAudio(packet: ByteArray) {
    val targets = synchronized(lock) { guests.filterValues { it.device != "Host phone" }.keys.toList() }
    targets.forEach { it.sendLive(packet) }
  }

  private fun startFrom(from: Double) {
    position = from
    startAt = now() + START_LEAD_MS - from
    playing = true
  }

  private fun pausedAt(at: Double) {
    position = at
    playing = false
  }

  // Playlist rules: a mirror of shared/playlist.ts, which has the tests.

  private fun remember(played: String?) {
    if (played == null || history.lastOrNull() == played) return
    history.add(played)
    while (history.size > HISTORY_LIMIT) history.removeAt(0)
  }

  private fun followingInLibrary(current: String?, library: List<String>): String? {
    if (library.isEmpty()) return null
    if (current == null) return library.first()
    val index = library.indexOf(current)
    return if (index >= 0) library.getOrNull(index + 1) else null
  }

  /** Up next first, then the library in order. False after the last song. */
  private fun goNext(): Boolean {
    val next = if (queue.isNotEmpty()) queue.removeAt(0) else followingInLibrary(track, listTracks())
    if (next == null) return false
    remember(track)
    track = next
    return true
  }

  /** Restarts after a few seconds of play; otherwise steps back through history. */
  private fun goPrevious(positionMs: Double) {
    if (positionMs > RESTART_AFTER_MS || history.isEmpty()) return
    val previous = history.removeAt(history.size - 1)
    track?.let { queue.add(0, it) }
    track = previous
  }

  private fun selectTrack(requested: String) {
    if (requested == track) return
    remember(track)
    track = requested
  }

  /** Returns "switched", "cleared" or "none", like removeTrack in shared/playlist.ts. */
  private fun removeFromPlaylist(removed: String, library: List<String>): String {
    queue.removeAll { it == removed }
    history.removeAll { it == removed }
    if (track != removed) return "none"
    val rest = library.filter { it != removed }
    val next = (if (queue.isNotEmpty()) queue.removeAt(0) else null)
      ?: followingInLibrary(removed, library) ?: rest.firstOrNull()
    track = if (next == removed) null else next
    return if (track != null) "switched" else "cleared"
  }

  /** Moves to the next song (Up next first, then the library), or stops after the last one. */
  private fun advance() {
    if (goNext()) startFrom(0.0) else pausedAt(0.0)
  }

  private fun currentPosition() = if (playing) maxOf(0.0, now() - startAt) else position

  private fun uniqueName(name: String): String {
    val taken = guests.values.map { it.name }.toSet()
    var candidate = name
    var copy = 2
    while (candidate in taken) candidate = "$name ${copy++}"
    return candidate
  }

  private fun sendToGuest(guestId: Int, message: JSONObject) {
    val target = synchronized(lock) { guests.entries.firstOrNull { it.value.id == guestId }?.key }
    target?.sendQuietly(message.toString())
  }

  private fun handleHostCommand(message: JSONObject, type: String) {
    if (type == "calibrate") {
      val forward = JSONObject().put("type", "calibrate")
        .put("startAt", message.getDouble("startAt"))
        .put("role", message.getString("role"))
        .put("profile", message.optString("profile", "deep"))
      return sendToGuest(message.getInt("guestId"), forward)
    }
    if (type == "adjust") {
      val forward = JSONObject().put("type", "adjust").put("deltaMs", message.getDouble("deltaMs"))
      return sendToGuest(message.getInt("guestId"), forward)
    }
    var tracksChanged = false
    synchronized(lock) {
      val requested = message.optString("track")
      when {
        type == "select" && requested in listTracks() -> {
          selectTrack(requested)
          if (playing) startFrom(0.0) else pausedAt(0.0)
        }
        type == "enqueue" && requested in listTracks() -> queue.add(requested)
        type == "dequeue" -> message.getInt("index").takeIf { it in queue.indices }?.let { queue.removeAt(it) }
        type == "next" && track != null && !live -> {
          val wasPlaying = playing
          if (!goNext()) return
          if (wasPlaying) startFrom(0.0) else pausedAt(0.0)
        }
        type == "previous" && track != null && !live -> {
          val wasPlaying = playing
          goPrevious(currentPosition())
          if (wasPlaying) startFrom(0.0) else pausedAt(0.0)
        }
        type == "remove-track" && requested in listTracks() -> {
          val wasPlaying = playing
          val outcome = removeFromPlaylist(requested, listTracks())
          File(musicDir, File(requested).name).delete()
          artwork.remove(requested)
          if (outcome == "switched" && wasPlaying) startFrom(0.0) else if (outcome != "none") pausedAt(0.0)
          tracksChanged = true
        }
        type == "play" && track != null && !playing && !live -> startFrom(position)
        type == "pause" && playing -> pausedAt(maxOf(0.0, now() - startAt))
        type == "restart" && track != null && !live -> startFrom(0.0)
        type == "seek" && track != null && !live -> {
          val to = maxOf(0.0, message.getDouble("position"))
          if (playing) startFrom(to) else pausedAt(to)
        }
        type == "move" -> {
          val from = message.getInt("from")
          val to = message.getInt("to")
          if (from !in queue.indices || to !in queue.indices) return
          queue.add(to, queue.removeAt(from))
        }
        type == "volume" -> volume = message.getDouble("level").coerceIn(0.0, 1.0)
        type == "vibe" && message.optString("mode") in VIBE_MODES -> vibe = message.getString("mode")
        type == "host-trim" -> hostTrimMs = message.getDouble("ms").coerceIn(-MAX_HOST_TRIM_MS, MAX_HOST_TRIM_MS)
        type == "calibration-status" -> {
          calibrationActive = message.getBoolean("active")
          calibratingGuest = if (message.isNull("guestId")) null else message.getInt("guestId")
        }
        else -> return
      }
    }
    if (tracksChanged) broadcast(tracksMessage())
    publishState()
  }

  private fun dropSilentGuests() {
    val silent = synchronized(lock) {
      guests.keys.filter { now() - it.lastHeard > GUEST_SILENCE_LIMIT_MS }
    }
    silent.forEach { peer ->
      try {
        peer.close(WebSocketFrame.CloseCode.GoingAway, "Silent", false)
      } catch (error: IOException) {
        Log.w(TAG, "Could not close a silent guest", error)
      }
    }
  }

  private inner class Peer(handshake: IHTTPSession, private val canHost: Boolean) : WebSocket(handshake) {
    @Volatile var lastHeard = now()

    private val messages = ConcurrentLinkedQueue<() -> Unit>()
    private val livePackets = ConcurrentLinkedQueue<ByteArray>()
    private val wake = Semaphore(0)
    @Volatile private var open = true

    /**
     * One writer per peer, so a slow phone can't hold up the others. Messages always go
     * before shared audio: a clock reply stuck behind audio would make the guest think the
     * host's clock is further away than it is, and throw every phone out of sync.
     */
    private val writer = thread(name = "HuddlePeer", isDaemon = true) {
      while (open) {
        wake.tryAcquire(1, TimeUnit.SECONDS)
        try {
          val message = messages.poll()
          if (message != null) message() else livePackets.poll()?.let { send(it) }
        } catch (error: IOException) {
          Log.w(TAG, "Could not reach a peer", error)
        }
      }
    }

    private fun enqueue(action: () -> Unit) {
      messages.add(action)
      wake.release()
    }

    fun sendQuietly(message: String) = enqueue { send(message) }

    /** The server time is read just before sending, so waiting in the queue can't skew it. */
    fun sendPong(clientTime: Double) = enqueue {
      send(JSONObject().put("type", "pong").put("clientTime", clientTime).put("serverTime", now()).toString())
    }

    /** Old audio is useless to a guest, so a backlog drops the oldest packets first. */
    fun sendLive(packet: ByteArray) {
      while (livePackets.size >= MAX_QUEUED_LIVE_PACKETS) livePackets.poll()
      livePackets.add(packet)
      wake.release()
    }

    override fun onOpen() {
      synchronized(lock) { peers.add(this) }
    }

    override fun onClose(code: WebSocketFrame.CloseCode?, reason: String?, initiatedByRemote: Boolean) {
      open = false
      wake.release()
      val removed = synchronized(lock) {
        peers.remove(this)
        guests.remove(this)
      }
      if (removed != null) {
        Log.i(TAG, "${removed.name} disconnected ($code)")
        publishState()
      }
    }

    override fun onMessage(frame: WebSocketFrame) {
      lastHeard = now()
      val message = try {
        JSONObject(frame.textPayload)
      } catch (error: JSONException) {
        return
      }
      when (val type = message.optString("type")) {
        "ping" -> sendPong(message.getDouble("clientTime"))
        "hello" -> {
          sendQuietly(tracksMessage())
          publishState()
        }
        "joined" -> {
          synchronized(lock) {
            if (this !in guests) {
              val device = message.optString("device").take(30)
              val requested = message.optString("name").trim().take(MAX_NAME_LENGTH)
              guests[this] = Guest(nextGuestId++, uniqueName(requested.ifEmpty { device }), device)
            }
          }
          guests[this]?.let { sendQuietly(JSONObject().put("type", "welcome").put("guestId", it.id).toString()) }
          publishState()
        }
        "ended" -> {
          synchronized(lock) {
            val finished = now() - startAt >= message.getDouble("duration") * 1000 - 1000
            if (playing && message.optString("track") == track && finished) advance()
          }
          publishState()
        }
        else -> if (canHost) handleHostCommand(message, type)
      }
    }

    override fun onPong(pong: WebSocketFrame?) {}

    override fun onException(exception: IOException?) {
      Log.w(TAG, "Socket error", exception)
    }
  }

  companion object {
    /** Lets the capture service reach the running server. */
    @Volatile var current: HuddleServer? = null
  }
}
