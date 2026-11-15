import { calibrationSounds, PROFILES } from '../shared/calibration.ts';
import { median } from '../shared/clock.ts';
import type { PlayState, VibeMode } from '../shared/protocol.ts';
import { audioTimeFor, playChirps, trackAudioClock } from './audio-clock.ts';
import { connect, deviceName } from './connection.ts';
import { swapText } from './motion.ts';
import { createSheet } from './sheet.ts';
import { initTheme, toggleTheme } from './theme.ts';

const MIN_SCHEDULE_AHEAD_S = 0.15;
const RESYNC_THRESHOLD_MS = 40;
const SOFT_CORRECTION_MS = 8;
/** Speeds up or slows down by 1 ms per second, too little to hear. */
const SOFT_RATE_STEP = 0.001;
const DRIFT_READINGS = 3;
const MAX_NUDGE_MS = 500;
const NUDGE_KEY = 'huddle-nudge';
const NAME_KEY = 'huddle-name';
const LIVE_SAMPLE_RATE = 48000;
const LIVE_TIMESTAMP_BYTES = 8;
/** Room for Wi-Fi hiccups before a live chunk has to be played. */
const LIVE_LEAD_MS = 500;
const ORB_ATTACK = 0.45;
const ORB_RELEASE = 0.08;
const VOLUME_GLIDE_S = 0.08;
/** Flashing faster than three times a second can trigger seizures, so beats closer than this are skipped. */
const MIN_FLASH_GAP_MS = 334;
const FLASH_DECAY = 0.88;
const ONSET_RISE = 1.6;
const ONSET_FLOOR = 0.2;
const AVERAGE_FOLLOW = 0.02;
const TORCH_ON_MS = 70;
const VIBE_NOTES: Record<VibeMode, string> = {
  lights: 'Every phone glows with the beat. Flashes are limited to 3 a second.',
  torch: 'Your flashlight blinks on the beat; guests get the light show. Limited to 3 a second.',
  nowplaying: 'Big enough to read from across the room.',
};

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
const panel = document.querySelector<HTMLElement>('#panel')!;
const hostInvite = document.querySelector<HTMLElement>('#host-invite')!;
const hostQr = document.querySelector<HTMLElement>('#host-qr')!;
const hostLink = document.querySelector<HTMLElement>('#host-link')!;
const hostGuests = document.querySelector<HTMLElement>('#host-guests')!;
const overlay = document.querySelector<HTMLElement>('#calibration-overlay')!;
const vibe = document.querySelector<HTMLElement>('#vibe')!;
const vibeModes = document.querySelector<HTMLElement>('.vibe-modes')!;
const vibeNote = document.querySelector<HTMLElement>('#vibe-note')!;
const nowPlaying = document.querySelector<HTMLElement>('#now-playing')!;
const npStatus = document.querySelector<HTMLElement>('#np-status')!;
const npTitle = document.querySelector<HTMLElement>('#np-title')!;
const npFill = document.querySelector<HTMLElement>('#np-fill')!;
const npElapsed = document.querySelector<HTMLElement>('#np-elapsed')!;
const npLength = document.querySelector<HTMLElement>('#np-length')!;
const lights = document.querySelector<HTMLElement>('#lights')!;
const lightsGlow = document.querySelector<HTMLElement>('.lights-glow')!;
const syncLabel = document.querySelector<HTMLElement>('#sync-label')!;
const syncDot = document.querySelector<HTMLElement>('#sync-dot')!;
const themeToggle = document.querySelector<HTMLButtonElement>('#theme-toggle')!;
const timingSheet = createSheet(document.querySelector<HTMLElement>('#timing-layer')!);
const lightsWhite = document.querySelector<HTMLElement>('.lights-white')!;
const overlayTurn = document.querySelector<HTMLElement>('#calibration-turn')!;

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
let orbLevel = 0;
let masterGain: GainNode | null = null;
let myGuestId: number | null = null;
let averageLevel = 0;
let flash = 0;
let lastFlash = 0;
let vibeMode: VibeMode = 'nowplaying';
const isHostListener = new URLSearchParams(location.search).has('autojoin');

const connection = connect({
  onState: (next) => {
    // Shared audio floods the network, so clock readings from that time are re-taken.
    if (state?.live && !next.live) connection.resync();
    state = next;
    renderVibe(next);
    applyVolume();
    renderOverlay();
    if (isHostListener) {
      const others = next.guests - 1;
      swapText(hostGuests, others ? `${others} ${others === 1 ? 'guest' : 'guests'} listening` : 'No guests yet');
    }
    reconcile();
  },
  onWelcome: (guestId) => {
    myGuestId = guestId;
    renderOverlay();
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
  onCalibrate: (startAt, role, profile) => {
    const offset = connection.clockOffset();
    if (!context || !output || offset === null) return;
    const { periodMs, guestDelayMs, count } = PROFILES[profile];
    const sounds = calibrationSounds(profile, context.sampleRate);
    const delay = role === 'target' ? guestDelayMs : 0;
    const times = Array.from({ length: count }, (_, beat) => startAt + delay + beat * periodMs + nudgeMs);
    playChirps(context, output, role === 'target' ? sounds.guest : sounds.host, times, offset);
    calibrating = true;
    renderStatus();
    setTimeout(() => {
      calibrating = false;
      renderStatus();
    }, startAt - offset - performance.now() + count * periodMs);
  },
  onLiveAudio: (packet) => playLive(packet),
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

/** Each packet is a server timestamp followed by stereo 16-bit audio. */
function playLive(packet: ArrayBuffer) {
  const offset = connection.clockOffset();
  if (!context || !output || offset === null || !state?.live) return;
  const capturedAt = new DataView(packet).getFloat64(0, true);
  const pcm = new Int16Array(packet, LIVE_TIMESTAMP_BYTES);
  const frames = pcm.length / 2;
  const audio = context.createBuffer(2, frames, LIVE_SAMPLE_RATE);
  const left = audio.getChannelData(0);
  const right = audio.getChannelData(1);
  for (let frame = 0; frame < frames; frame++) {
    left[frame] = pcm[frame * 2] / 32768;
    right[frame] = pcm[frame * 2 + 1] / 32768;
  }
  const when = audioTimeFor(capturedAt + LIVE_LEAD_MS + nudgeMs, offset, context);
  if (when < context.currentTime) return;
  const chunk = context.createBufferSource();
  chunk.buffer = audio;
  chunk.connect(output);
  chunk.start(when);
}

/** Glides to the host's master volume rather than jumping, so changes sound smooth. */
function applyVolume() {
  if (!context || !masterGain || !state) return;
  masterGain.gain.setTargetAtTime(state.volume, context.currentTime, VOLUME_GLIDE_S);
}

function renderOverlay() {
  const show = Boolean(state?.calibration.active && context && !isHostListener);
  overlay.classList.toggle('visible', show);
  overlay.inert = !show;
  overlay.setAttribute('aria-hidden', String(!show));
  if (!show) return;
  const myTurn = state!.calibration.guestId === myGuestId;
  overlay.classList.toggle('is-turn', myTurn);
  swapText(overlayTurn, myTurn
    ? 'Calibrating this phone now. Keep it still and the room quiet.'
    : 'Another phone is being calibrated. Your turn is coming.');
}

/** On the host's own phone, the Listen tab shows the code guests scan. */
async function showHostInvite() {
  panel.hidden = true;
  vibe.hidden = false;
  vibeModes.addEventListener('click', (event) => {
    const mode = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.mode as VibeMode | undefined;
    if (mode) connection.send({ type: 'vibe', mode });
  });
  const info: { url: string; qr: string } = await (await fetch('/api/info')).json();
  hostQr.innerHTML = info.qr;
  hostLink.textContent = info.url;
}

function reconcile() {
  renderStatus();
  if (!context || !state) return;
  if (state.live) {
    stopSource();
    return;
  }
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
  lastDrift = drift;
  renderSyncPill();
  if (driftReadings.length < DRIFT_READINGS) return;
  if (Math.abs(drift) > RESYNC_THRESHOLD_MS && scheduledKey) schedule(scheduledKey);
  else if (Math.abs(drift) > SOFT_CORRECTION_MS) setRate(1 + Math.sign(drift) * SOFT_RATE_STEP);
  else setRate(1);
}

let lastDrift: number | null = null;

/** The pill at the top: one glance tells you whether this phone is with the others. */
function renderSyncPill() {
  const playing = Boolean(state?.playing && source);
  const label = !connected ? 'Reconnecting'
    : calibrating ? 'Syncing'
    : state?.live ? 'Live'
    : playing && lastDrift !== null && Math.abs(lastDrift) <= RESYNC_THRESHOLD_MS ? 'In sync'
    : playing ? 'Catching up'
    : 'Connected';
  syncLabel.textContent = label;
  syncDot.classList.toggle('offline', !connected);
}

function renderStatus() {
  swapText(trackName, state?.live ? 'Live audio' : state?.track?.replace(/\.[^.]+$/, '') ?? 'No song yet', { blur: true });
  swapText(statusText, statusMessage());
  renderSyncPill();
}

function statusMessage(): string {
  if (!connected) return 'Reconnecting';
  if (calibrating) return 'Calibrating. Hold this phone near the host';
  if (context?.state === 'suspended') return 'Tap anywhere to resume';
  if (state?.live) return 'Playing from the host';
  if (loadFailed && loadFailed === state?.track) return "This phone can't play that file";
  if (loadingTrack) return 'Loading song';
  return state?.playing ? 'Playing' : 'Waiting for the host';
}

function animateOrb() {
  if (output) {
    const levels = new Uint8Array(output.fftSize);
    output.getByteTimeDomainData(levels);
    const peak = levels.reduce((max, value) => Math.max(max, Math.abs(value - 128)), 0) / 128;
    // Rises quickly with the beat, then settles slowly, like a real speaker cone.
    orbLevel += (peak - orbLevel) * (peak > orbLevel ? ORB_ATTACK : ORB_RELEASE);
    orb.style.setProperty('--level', orbLevel.toFixed(3));
    animateLights(peak);
  }
  if (isHostListener && vibeMode === 'nowplaying') renderNowPlaying();
  requestAnimationFrame(animateOrb);
}

/**
 * Every phone reacts to its own synced audio, so the light show lines up across the room
 * without any extra messages. A beat is a sudden rise above the recent average.
 */
function animateLights(peak: number) {
  averageLevel += (peak - averageLevel) * AVERAGE_FOLLOW;
  const now = performance.now();
  const lightsOn = (vibeMode === 'lights' || vibeMode === 'torch') && Boolean(state?.playing || state?.live);
  const onset = peak > ONSET_FLOOR && peak > averageLevel * ONSET_RISE && now - lastFlash > MIN_FLASH_GAP_MS;
  if (onset && lightsOn) {
    lastFlash = now;
    flash = 1;
    if (isHostListener && vibeMode === 'torch') {
      window.ReactNativeWebView?.postMessage('torch-on');
      setTimeout(() => window.ReactNativeWebView?.postMessage('torch-off'), TORCH_ON_MS);
    }
  }
  flash *= FLASH_DECAY;
  lights.classList.toggle('on', lightsOn);
  if (!lightsOn) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  lightsGlow.style.opacity = calm ? '0.5' : (0.25 + orbLevel * 0.45 + flash * 0.3).toFixed(3);
  lightsWhite.style.opacity = calm ? '0' : (flash * 0.85).toFixed(3);
}

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function renderNowPlaying() {
  const offset = connection.clockOffset();
  if (!state) return;
  const length = buffer && bufferTrack === state.track ? buffer.duration * 1000 : 0;
  const position = state.playing && offset !== null ? performance.now() + offset - state.startAt : state.position;
  const share = length ? Math.min(1, Math.max(0, position / length)) : 0;
  npFill.style.transform = `scaleX(${share.toFixed(4)})`;
  npElapsed.textContent = formatTime(position);
  npLength.textContent = length ? formatTime(length) : '–:––';
}

/** The host's Vibe tab: pick a mode for the whole party. */
function renderVibe(current: PlayState) {
  vibeMode = current.vibe;
  if (!isHostListener) return;
  const index = ['lights', 'torch', 'nowplaying'].indexOf(current.vibe);
  vibeModes.style.setProperty('--index', String(index));
  for (const button of vibeModes.querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === current.vibe));
  }
  swapText(vibeNote, VIBE_NOTES[current.vibe]);
  nowPlaying.hidden = current.vibe !== 'nowplaying';
  swapText(npStatus, current.live ? 'Sharing phone audio' : current.playing ? 'Now playing' : 'Paused');
  swapText(npTitle, current.live ? 'Phone audio' : current.track?.replace(/\.[^.]+$/, '') ?? 'No song yet', { blur: true });
  window.ReactNativeWebView?.postMessage(current.vibe === 'nowplaying' ? 'bright-off' : 'bright-on');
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
  masterGain = context.createGain();
  output.connect(masterGain).connect(context.destination);
  applyVolume();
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
  const showPlayer = () => {
    joinView.hidden = true;
    playerView.hidden = false;
  };
  showPlayer();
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
if (isHostListener) {
  // The host app plays through this page and has no tap to wait for.
  nameInput.value = 'Host';
  joinForm.requestSubmit();
  void showHostInvite();
}
setInterval(() => {
  reconcile();
  checkDrift();
}, 1000);

initTheme();
themeToggle.addEventListener('click', () => toggleTheme(themeToggle));
document.querySelector<HTMLButtonElement>('#timing-open')!.addEventListener('click', () => timingSheet.open());
