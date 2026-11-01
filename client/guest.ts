import {
  CHIRP_COUNT,
  CHIRP_PERIOD_MS,
  GUEST_CHIRP,
  GUEST_CHIRP_DELAY_MS,
  HOST_CHIRP,
  makeChirp,
} from '../shared/calibration.ts';
import { median } from '../shared/clock.ts';
import type { PlayState } from '../shared/protocol.ts';
import { audioTimeFor, playChirps, trackAudioClock } from './audio-clock.ts';
import { connect, deviceName } from './connection.ts';

const MIN_SCHEDULE_AHEAD_S = 0.15;
const RESYNC_THRESHOLD_MS = 40;
const SOFT_CORRECTION_MS = 8;
/** Speeds up or slows down by 1 ms per second, too little to hear. */
const SOFT_RATE_STEP = 0.001;
const DRIFT_READINGS = 3;
const MAX_NUDGE_MS = 500;
const NUDGE_KEY = 'huddle-nudge';
const NAME_KEY = 'huddle-name';

const joinView = document.querySelector<HTMLElement>('#join')!;
const playerView = document.querySelector<HTMLElement>('#player')!;
const joinForm = document.querySelector<HTMLFormElement>('#join-form')!;
const nameInput = document.querySelector<HTMLInputElement>('#guest-name')!;
const nameError = document.querySelector<HTMLElement>('#name-error')!;
const trackName = document.querySelector<HTMLElement>('#track')!;
const statusText = document.querySelector<HTMLElement>('#status')!;
const timingText = document.querySelector<HTMLElement>('#timing')!;
const nudgeInput = document.querySelector<HTMLInputElement>('#nudge')!;
const nudgeValue = document.querySelector<HTMLOutputElement>('#nudge-value')!;
const orb = document.querySelector<HTMLElement>('#orb')!;

let state: PlayState | null = null;
let connected = false;
let context: AudioContext | null = null;
let output: AnalyserNode | null = null;
let buffer: AudioBuffer | null = null;
let bufferTrack: string | null = null;
let loadingTrack: string | null = null;
let loadFailed: string | null = null;
let source: AudioBufferSourceNode | null = null;
/** Identifies the play command the current source belongs to. */
let scheduledKey: string | null = null;
/** Audio-clock time at which position 0 of the source plays. */
let sourceZero = 0;
let driftReadings: number[] = [];
let sourceRate = 1;
let rateSince = 0;
let calibrating = false;
let nudgeMs = readNudge();
let guestName = '';

const connection = connect({
  onState: (next) => {
    state = next;
    reconcile();
  },
  onTracks: () => {},
  onConnection: (isConnected) => {
    connected = isConnected;
    if (isConnected) {
      loadFailed = null;
      if (context) connection.send({ type: 'joined', name: guestName, device: deviceName() });
    }
    renderStatus();
  },
  onCalibrate: (startAt, role) => {
    const offset = connection.clockOffset();
    if (!context || !output || offset === null) return;
    const delay = role === 'target' ? GUEST_CHIRP_DELAY_MS : 0;
    const sweep = role === 'target' ? GUEST_CHIRP : HOST_CHIRP;
    const times = Array.from({ length: CHIRP_COUNT }, (_, beat) =>
      startAt + delay + beat * CHIRP_PERIOD_MS + nudgeMs);
    playChirps(context, output, makeChirp(context.sampleRate, sweep), times, offset);
    calibrating = true;
    renderStatus();
    setTimeout(() => {
      calibrating = false;
      renderStatus();
    }, startAt - offset - performance.now() + CHIRP_COUNT * CHIRP_PERIOD_MS);
  },
  onAdjust: (deltaMs) => {
    nudgeMs = Math.round(Math.max(-MAX_NUDGE_MS, Math.min(MAX_NUDGE_MS, nudgeMs + deltaMs)));
    renderNudge();
    saveNudge();
    scheduledKey = null;
    reconcile();
  },
});

function readNudge(): number {
  try {
    return Number(localStorage.getItem(NUDGE_KEY)) || 0;
  } catch {
    return 0;
  }
}

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveName() {
  try {
    localStorage.setItem(NAME_KEY, guestName);
  } catch {
    // The saved name is only a convenience.
  }
}

function saveNudge() {
  try {
    localStorage.setItem(NUDGE_KEY, String(nudgeMs));
  } catch {
    // The saved value is only a convenience.
  }
}

/** A faster source reaches each position sooner, which moves its effective zero earlier. */
function settleRate() {
  if (!context) return;
  sourceZero -= (sourceRate - 1) * (context.currentTime - rateSince);
  rateSince = context.currentTime;
}

function setRate(rate: number) {
  settleRate();
  sourceRate = rate;
  if (source) source.playbackRate.value = rate;
}

function stopSource() {
  if (source) {
    const stopping = source;
    source = null;
    stopping.onended = null;
    stopping.stop();
  }
  scheduledKey = null;
  driftReadings = [];
}

function schedule(key: string) {
  const offset = connection.clockOffset();
  if (!state || !context || !output || !buffer || offset === null) return;
  stopSource();
  const zero = audioTimeFor(state.startAt + nudgeMs, offset, context);
  const when = Math.max(zero, context.currentTime + MIN_SCHEDULE_AHEAD_S);
  const position = when - zero;
  scheduledKey = key;
  sourceZero = zero;
  sourceRate = 1;
  rateSince = when;
  if (position >= buffer.duration) return;

  const next = context.createBufferSource();
  next.buffer = buffer;
  next.connect(output);
  next.onended = () => {
    if (source === next && bufferTrack) {
      connection.send({ type: 'ended', track: bufferTrack, duration: next.buffer!.duration });
    }
  };
  next.start(when, position);
  source = next;
}

async function loadTrack(track: string) {
  if (!context || loadingTrack === track) return;
  loadingTrack = track;
  loadFailed = null;
  renderStatus();
  try {
    const response = await fetch(`/audio/${encodeURIComponent(track)}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const decoded = await context.decodeAudioData(await response.arrayBuffer());
    if (loadingTrack !== track) return;
    buffer = decoded;
    bufferTrack = track;
  } catch (error) {
    console.error(error);
    if (loadingTrack === track) loadFailed = track;
  }
  if (loadingTrack === track) loadingTrack = null;
  reconcile();
}

function reconcile() {
  renderStatus();
  if (!context || !state) return;
  if (state.track !== bufferTrack) {
    stopSource();
    buffer = null;
    bufferTrack = null;
    if (state.track && state.track !== loadFailed) void loadTrack(state.track);
    return;
  }
  if (!state.playing) {
    stopSource();
    return;
  }
  const key = `${state.track}:${state.startAt}`;
  if (scheduledKey !== key) schedule(key);
}

function checkDrift() {
  const offset = connection.clockOffset();
  if (!state?.playing || !context || !source || offset === null || context.state !== 'running') {
    timingText.textContent = 'Waiting';
    return;
  }
  if (context.currentTime < rateSince) return;
  settleRate();
  const errorMs = (sourceZero - audioTimeFor(state.startAt + nudgeMs, offset, context)) * 1000;
  driftReadings = [...driftReadings, errorMs].slice(-DRIFT_READINGS);
  const drift = median(driftReadings);
  timingText.textContent = `${drift >= 0 ? '+' : ''}${drift.toFixed(0)} ms`;
  if (driftReadings.length < DRIFT_READINGS) return;
  if (Math.abs(drift) > RESYNC_THRESHOLD_MS && scheduledKey) schedule(scheduledKey);
  else if (Math.abs(drift) > SOFT_CORRECTION_MS) setRate(1 + Math.sign(drift) * SOFT_RATE_STEP);
  else setRate(1);
}

function renderStatus() {
  trackName.textContent = state?.track?.replace(/\.[^.]+$/, '') ?? 'No song yet';
  if (!connected) statusText.textContent = 'Reconnecting';
  else if (calibrating) statusText.textContent = 'Calibrating. Hold this phone near the laptop';
  else if (context?.state === 'suspended') statusText.textContent = 'Tap anywhere to resume';
  else if (loadFailed && loadFailed === state?.track) statusText.textContent = "This phone can't play that file";
  else if (loadingTrack) statusText.textContent = 'Loading song';
  else if (state?.playing) statusText.textContent = 'Playing';
  else statusText.textContent = 'Waiting for the host';
}

function animateOrb() {
  if (output) {
    const levels = new Uint8Array(output.fftSize);
    output.getByteTimeDomainData(levels);
    const peak = levels.reduce((max, value) => Math.max(max, Math.abs(value - 128)), 0) / 128;
    orb.style.setProperty('--level', peak.toFixed(3));
  }
  requestAnimationFrame(animateOrb);
}

function renderNudge() {
  nudgeInput.value = String(nudgeMs);
  nudgeValue.textContent = `${nudgeMs > 0 ? '+' : ''}${nudgeMs} ms`;
}

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  guestName = nameInput.value.trim();
  if (!guestName) {
    nameError.textContent = 'Enter a name so the host can tell phones apart.';
    nameInput.focus();
    return;
  }
  nameError.textContent = '';
  saveName();
  context = new AudioContext();
  trackAudioClock(context);
  output = context.createAnalyser();
  output.fftSize = 512;
  output.connect(context.destination);
  context.onstatechange = () => {
    renderStatus();
    if (context?.state === 'running') scheduledKey = null;
    reconcile();
  };
  // iOS only unlocks audio for sound started inside the tap.
  const unlock = context.createBufferSource();
  unlock.buffer = context.createBuffer(1, 1, context.sampleRate);
  unlock.connect(context.destination);
  unlock.start();
  void context.resume();

  connection.send({ type: 'joined', name: guestName, device: deviceName() });
  joinView.hidden = true;
  playerView.hidden = false;
  animateOrb();
  reconcile();
});

document.addEventListener('pointerdown', () => {
  if (context?.state === 'suspended') void context.resume();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && context) {
    void context.resume();
    scheduledKey = null;
    reconcile();
  }
});

nudgeInput.addEventListener('input', () => {
  nudgeMs = Number(nudgeInput.value);
  renderNudge();
});

nudgeInput.addEventListener('change', () => {
  saveNudge();
  scheduledKey = null;
  reconcile();
});

nameInput.value = readName();
renderNudge();
setInterval(() => {
  reconcile();
  checkDrift();
}, 1000);
