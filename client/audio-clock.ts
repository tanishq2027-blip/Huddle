import { median } from '../shared/clock.ts';

const READING_INTERVAL_MS = 100;
const MAX_READINGS = 30;
const MIN_READINGS = 5;

const clockReadings = new WeakMap<AudioContext, number[]>();

/** The gap between performance time and the audio clock, in seconds, right now. */
function readClockGap(audio: AudioContext): number {
  const stamp = audio.getOutputTimestamp?.();
  if (stamp?.performanceTime) return stamp.contextTime! - stamp.performanceTime / 1000;
  const latency = audio.outputLatency || audio.baseLatency || 0;
  return audio.currentTime - latency - performance.now() / 1000;
}

/** Audio clock readings jump by a whole buffer, so keep many and use the middle one. */
export function trackAudioClock(audio: AudioContext) {
  const readings: number[] = [];
  clockReadings.set(audio, readings);
  setInterval(() => {
    if (audio.state !== 'running') {
      readings.length = 0;
      return;
    }
    readings.push(readClockGap(audio));
    if (readings.length > MAX_READINGS) readings.shift();
  }, READING_INTERVAL_MS);
}

/** Converts a server time to the audio-clock time that reaches the speaker at that moment. */
export function audioTimeFor(serverTime: number, offset: number, audio: AudioContext): number {
  const readings = clockReadings.get(audio) ?? [];
  const gap = readings.length >= MIN_READINGS ? median(readings) : readClockGap(audio);
  return (serverTime - offset) / 1000 + gap;
}

/** Plays a repeating sweep at scheduled server times. */
export function playChirps(
  audio: AudioContext,
  destination: AudioNode,
  chirp: Float32Array,
  serverTimes: number[],
  offset: number,
) {
  const buffer = audio.createBuffer(1, chirp.length, audio.sampleRate);
  buffer.getChannelData(0).set(chirp);
  for (const serverTime of serverTimes) {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    source.start(audioTimeFor(serverTime, offset, audio));
  }
}
