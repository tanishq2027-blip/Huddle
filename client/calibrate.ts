import { CHIRP_COUNT, CHIRP_PERIOD_MS, GUEST_CHIRP_DELAY_MS, analyzeRecording, summarizeRuns } from '../shared/calibration.ts';
import type { Measurement, RunSummary } from '../shared/calibration.ts';
import type { Connection } from './connection.ts';

const LEAD_MS = 1000;
const TAIL_MS = 700;
const RUNS = 3;

/** Records the room while both guests chirp, then returns how late the target was. */
async function measure(
  connection: Connection,
  referenceId: number,
  targetId: number,
  audio: AudioContext,
  microphone: MediaStream,
): Promise<Measurement> {
  const offset = connection.clockOffset();
  if (offset === null) throw new Error('The clock has not been measured yet');
  const startAt = performance.now() + offset + LEAD_MS;

  const chunks: Float32Array[] = [];
  const input = audio.createMediaStreamSource(microphone);
  const recorder = audio.createScriptProcessor(4096, 1, 1);
  const silence = audio.createGain();
  silence.gain.value = 0;
  recorder.onaudioprocess = (event) => chunks.push(event.inputBuffer.getChannelData(0).slice());
  input.connect(recorder).connect(silence).connect(audio.destination);

  connection.send({ type: 'calibrate', guestId: referenceId, startAt, role: 'reference' });
  connection.send({ type: 'calibrate', guestId: targetId, startAt, role: 'target' });
  await new Promise((resolve) => setTimeout(resolve, LEAD_MS + CHIRP_COUNT * CHIRP_PERIOD_MS + GUEST_CHIRP_DELAY_MS + TAIL_MS));
  input.disconnect();
  recorder.disconnect();

  const recording = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let position = 0;
  for (const chunk of chunks) {
    recording.set(chunk, position);
    position += chunk.length;
  }
  void saveRecording(recording, audio.sampleRate);
  return analyzeRecording(recording, audio.sampleRate);
}

/** Keeps the latest recording on the laptop so a failed calibration can be inspected. */
async function saveRecording(recording: Float32Array, sampleRate: number) {
  await fetch(`/api/calibration-recording?rate=${sampleRate}`, {
    method: 'POST',
    headers: { 'x-huddle-upload': '1' },
    body: recording.slice().buffer,
  }).catch(console.error);
}

/** Measures several times and corrects the target once, only if the runs agree. */
export async function calibrateGuest(connection: Connection, referenceId: number, targetId: number): Promise<RunSummary> {
  const microphone = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const audio = new AudioContext();
  try {
    await audio.resume();
    const runs: Measurement[] = [];
    for (let run = 0; run < RUNS; run++) runs.push(await measure(connection, referenceId, targetId, audio, microphone));
    const summary = summarizeRuns(runs);
    if (summary.steady && summary.errorMs !== null) {
      connection.send({ type: 'adjust', guestId: targetId, deltaMs: -summary.errorMs });
    }
    return summary;
  } finally {
    microphone.getTracks().forEach((track) => track.stop());
    await audio.close();
  }
}
