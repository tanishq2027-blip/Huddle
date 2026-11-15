package com.huddle.server

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.concurrent.thread

private const val TAG = "HuddleCapture"
private const val CHANNEL_ID = "huddle-sharing"
private const val NOTIFICATION_ID = 1
private const val SAMPLE_RATE = 48000
private const val CHANNELS = 2
private const val CHUNK_MS = 100
private const val CHUNK_BYTES = SAMPLE_RATE * CHANNELS * 2 * CHUNK_MS / 1000
private const val TIMESTAMP_BYTES = 8
private const val MAX_CLOCK_SLIP_MS = 50.0
private const val SILENCE_NOTICE_MS = 5000.0
/** Must match LIVE_LEAD_MS in client/guest.ts. */
private const val LIVE_LEAD_MS = 500.0
/** Android's volume change broadcast; not in the public SDK constants, but sent on every press. */
private const val VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION"
private const val EXTRA_STREAM_TYPE = "android.media.EXTRA_VOLUME_STREAM_TYPE"

/** Captures what other apps play and streams it to guests with timestamps. */
class CaptureService : Service() {
  private var projection: MediaProjection? = null
  @Volatile private var running = false
  private var savedAlarmVolume: Int? = null
  private var volumeKeys: BroadcastReceiver? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      finish()
      return START_NOT_STICKY
    }
    val data = intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
    val code = intent?.getIntExtra(EXTRA_CODE, 0) ?: 0
    if (data == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
    val manager = getSystemService(MediaProjectionManager::class.java)
    val granted = manager.getMediaProjection(code, data)
    if (granted == null) {
      finish()
      return START_NOT_STICKY
    }
    granted.registerCallback(object : MediaProjection.Callback() {
      override fun onStop() = finish()
    }, Handler(Looper.getMainLooper()))
    projection = granted
    running = true
    muteSourceApps()
    HuddleServer.current?.setLive(true)
    thread(name = TAG) { capture(granted) }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    finish()
    super.onDestroy()
  }

  /** The source app would play ahead of the guests, so only the delayed copy stays audible. */
  private fun muteSourceApps() {
    val audio = getSystemService(AudioManager::class.java)
    val alarmMax = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
    val musicLevel = audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() /
      audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    try {
      savedAlarmVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM)
      audio.setStreamVolume(AudioManager.STREAM_ALARM, (alarmMax * musicLevel).roundToInt(), 0)
    } catch (error: SecurityException) {
      savedAlarmVolume = null
      Log.w(TAG, "Could not match the alarm volume", error)
    }
    audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
    watchVolumeKeys(audio)
  }

  /**
   * The volume buttons control media, which unmutes the source app and makes it play ahead of
   * the guests. While sharing, each press is moved onto Huddle's delayed copy instead.
   */
  private fun watchVolumeKeys(audio: AudioManager) {
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        if (intent.getIntExtra(EXTRA_STREAM_TYPE, -1) != AudioManager.STREAM_MUSIC) return
        if (audio.isStreamMute(AudioManager.STREAM_MUSIC)) return
        val level = audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() /
          audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        try {
          audio.setStreamVolume(
            AudioManager.STREAM_ALARM,
            (audio.getStreamMaxVolume(AudioManager.STREAM_ALARM) * level).roundToInt(),
            0,
          )
        } catch (error: SecurityException) {
          Log.w(TAG, "Could not follow the volume buttons", error)
        }
        audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
      }
    }
    registerReceiver(receiver, IntentFilter(VOLUME_CHANGED), Context.RECEIVER_EXPORTED)
    volumeKeys = receiver
  }

  private fun restoreSourceApps() {
    volumeKeys?.let { unregisterReceiver(it) }
    volumeKeys = null
    val audio = getSystemService(AudioManager::class.java)
    audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
    savedAlarmVolume?.let { audio.setStreamVolume(AudioManager.STREAM_ALARM, it, 0) }
    savedAlarmVolume = null
  }

  private fun finish() {
    if (running) {
      HuddleServer.current?.setLive(false)
      restoreSourceApps()
    }
    running = false
    projection?.stop()
    projection = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun notification(): Notification {
    val channel = NotificationChannel(CHANNEL_ID, "Audio sharing", NotificationManager.IMPORTANCE_LOW)
    getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    return Notification.Builder(this, CHANNEL_ID)
      .setContentTitle("Huddle is sharing audio")
      .setContentText("Guests can hear what this phone plays.")
      .setSmallIcon(applicationInfo.icon)
      .setOngoing(true)
      .build()
  }

  @SuppressLint("MissingPermission")
  private fun capture(source: MediaProjection) {
    val config = AudioPlaybackCaptureConfiguration.Builder(source)
      .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
      .addMatchingUsage(AudioAttributes.USAGE_GAME)
      .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
      .excludeUid(Process.myUid())
      .build()
    val format = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
      .setSampleRate(SAMPLE_RATE)
      .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
      .build()
    val record = AudioRecord.Builder()
      .setAudioFormat(format)
      .setBufferSizeInBytes(CHUNK_BYTES * 4)
      .setAudioPlaybackCaptureConfig(config)
      .build()

    val pcm = ShortArray(CHUNK_BYTES / 2)
    var chunkTime = Double.NaN
    var lastSound = Double.NaN
    val hostPlayback = HostPlayback(
      SAMPLE_RATE,
      { LIVE_LEAD_MS + (HuddleServer.current?.hostTrimMs ?: 0.0) },
    ) { HuddleServer.current?.now() ?: 0.0 }
    record.startRecording()
    try {
      while (running) {
        var filled = 0
        while (filled < pcm.size && running) {
          val read = record.read(pcm, filled, pcm.size - filled)
          if (read < 0) return
          filled += read
        }
        val server = HuddleServer.current ?: return
        val now = server.now()
        val measured = now - CHUNK_MS
        // Evenly spaced times let guests join chunks without gaps.
        val next = chunkTime + CHUNK_MS
        chunkTime = if (next.isNaN() || abs(next - measured) > MAX_CLOCK_SLIP_MS) measured else next

        if (lastSound.isNaN() || pcm.any { it.toInt() != 0 }) lastSound = now
        server.setLiveSilent(now - lastSound > SILENCE_NOTICE_MS)

        val packet = ByteBuffer.allocate(TIMESTAMP_BYTES + CHUNK_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        packet.putDouble(chunkTime)
        packet.asShortBuffer().put(pcm)
        server.sendLiveAudio(packet.array())
        hostPlayback.enqueue(chunkTime, pcm.copyOf())
      }
    } catch (error: IllegalStateException) {
      Log.w(TAG, "Capture stopped", error)
    } finally {
      hostPlayback.stop()
      record.stop()
      record.release()
    }
  }

  companion object {
    private const val ACTION_STOP = "com.huddle.server.STOP"
    private const val EXTRA_CODE = "code"
    private const val EXTRA_DATA = "data"

    fun start(context: Context, code: Int, data: Intent) {
      val intent = Intent(context, CaptureService::class.java)
        .putExtra(EXTRA_CODE, code)
        .putExtra(EXTRA_DATA, data)
      context.startForegroundService(intent)
    }

    fun stop(context: Context) {
      context.startService(Intent(context, CaptureService::class.java).setAction(ACTION_STOP))
    }
  }
}
