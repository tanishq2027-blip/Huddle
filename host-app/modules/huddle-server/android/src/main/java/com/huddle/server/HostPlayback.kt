package com.huddle.server

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTimestamp
import android.media.AudioTrack
import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread

private const val MS_PER_SECOND = 1000.0
private const val NANOS_PER_SECOND = 1_000_000_000.0
private const val FRAME_SAMPLES = 2
private const val POLL_MS = 5L
/** A chunk this late would only add to the delay, so it is dropped to catch up. */
private const val MAX_LATE_MS = 150.0

private class Chunk(val capturedAt: Double, val pcm: ShortArray)

/**
 * Plays captured audio on the host, delayed to match the guests. It uses the alarm
 * stream because the media stream is muted while sharing to silence the source app.
 */
class HostPlayback(
  private val sampleRate: Int,
  private val delayMs: () -> Double,
  private val now: () -> Double,
) {
  private val chunks = LinkedBlockingQueue<Chunk>()
  private val timestamp = AudioTimestamp()
  private var framesWritten = 0L
  @Volatile private var running = true

  private val track = AudioTrack.Builder()
    .setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
        .build(),
    )
    .setAudioFormat(
      AudioFormat.Builder()
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setSampleRate(sampleRate)
        .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
        .build(),
    )
    .setTransferMode(AudioTrack.MODE_STREAM)
    .build()

  private val worker = thread(name = "HuddleHostPlayback") {
    track.play()
    try {
      while (running) playNext(chunks.take())
    } catch (error: InterruptedException) {
      Thread.currentThread().interrupt()
    } finally {
      track.pause()
      track.flush()
      track.release()
    }
  }

  fun enqueue(capturedAt: Double, pcm: ShortArray) {
    chunks.put(Chunk(capturedAt, pcm))
  }

  fun stop() {
    running = false
    worker.interrupt()
  }

  /** Time until audio written now would reach the speaker. */
  private fun pendingMs(): Double {
    val played = if (track.getTimestamp(timestamp)) {
      val elapsed = (System.nanoTime() - timestamp.nanoTime) / NANOS_PER_SECOND
      timestamp.framePosition + elapsed * sampleRate
    } else {
      track.playbackHeadPosition.toDouble()
    }
    return maxOf(0.0, framesWritten - played) * MS_PER_SECOND / sampleRate
  }

  private fun playNext(chunk: Chunk) {
    val target = chunk.capturedAt + delayMs()
    var wait = target - (now() + pendingMs())
    while (wait > 0 && running) {
      Thread.sleep(POLL_MS)
      wait = target - (now() + pendingMs())
    }
    if (wait < -MAX_LATE_MS) return
    track.write(chunk.pcm, 0, chunk.pcm.size)
    framesWritten += chunk.pcm.size / FRAME_SAMPLES
  }
}
