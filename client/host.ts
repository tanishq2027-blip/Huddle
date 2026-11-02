import type { Guest, PlayState } from '../shared/protocol.ts';
import { calibrateGuest } from './calibrate.ts';
import { connect, HOST_DEVICES } from './connection.ts';
import { createEntranceTracker, leaveThen, swapText } from './motion.ts';
import { drawPlacement } from './placement.ts';
import type { CalibrationStatus } from './placement.ts';
import { enableQueueDrag, isDraggingQueue } from './queue-drag.ts';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}

const AUDIO_EXTENSIONS: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/flac': '.flac',
  'audio/ogg': '.ogg',
};
const SEEK_STEPS = 1000;
/** Volume changes are sent at most this often while dragging. */
const VOLUME_SEND_MS = 80;
const inApp = Boolean(window.ReactNativeWebView);
/** In the app, Control and Music are separate tabs showing parts of this page. */
const view = new URLSearchParams(location.search).get('view');

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const qr = $<HTMLElement>('#qr');
const invite = $<HTMLElement>('#invite');
const guestLink = $<HTMLAnchorElement>('#guest-link');
const guestCount = $<HTMLElement>('#guests');
const connectionText = $<HTMLElement>('#connection');
const helpButton = $<HTMLButtonElement>('#help');
const modeGroup = $<HTMLElement>('#mode');
const modeSongs = $<HTMLButtonElement>('#mode-songs');
const modeShare = $<HTMLButtonElement>('#mode-share');
const playerStatus = $<HTMLElement>('#player-status');
const trackName = $<HTMLElement>('#track');
const songControls = $<HTMLElement>('#song-controls');
const shareControls = $<HTMLElement>('#share-controls');
const elapsed = $<HTMLElement>('#elapsed');
const duration = $<HTMLElement>('#duration');
const seek = $<HTMLInputElement>('#seek');
const playButton = $<HTMLButtonElement>('#play');
const restartButton = $<HTMLButtonElement>('#restart');
const nextButton = $<HTMLButtonElement>('#next');
const shareButton = $<HTMLButtonElement>('#share');
const shareStatus = $<HTMLElement>('#share-status');
const volume = $<HTMLInputElement>('#volume');
const volumeValue = $<HTMLOutputElement>('#volume-value');
const queueList = $<HTMLElement>('#queue');
const queueEmpty = $<HTMLElement>('#queue-empty');
const trackList = $<HTMLElement>('#tracks');
const guestList = $<HTMLElement>('#guest-list');
const calibrateAllButton = $<HTMLButtonElement>('#calibrate-all');
const calibrateStatus = $<HTMLElement>('#calibrate-status');
const upload = $<HTMLInputElement>('#upload');
const uploadLabel = upload.closest<HTMLElement>('label')!;
const uploadStatus = $<HTMLElement>('#upload-status');
const sheet = $<HTMLElement>('#calibration-sheet');
const sheetHint = $<HTMLElement>('#sheet-hint');
const sheetStatus = $<HTMLElement>('#sheet-status');
const sheetStart = $<HTMLButtonElement>('#sheet-start');
const sheetClose = $<HTMLButtonElement>('#sheet-close');
const placement = $<SVGSVGElement>('#placement');

let state: PlayState | null = null;
let tracks: string[] = [];
let calibrating = false;
let stopAfterCurrent = false;
let shareMode = false;
let seeking = false;
let adjustingVolume = false;
let lastVolumeSend = 0;
let calibrationStatuses = new Map<number, CalibrationStatus>();
const durations = new Map<string, number>();
const liveDot = $<HTMLElement>('#live-dot');
const partyCard = $<HTMLElement>('#party-card');
const partyGuests = $<HTMLElement>('#party-guests');
const partyGuestsLabel = $<HTMLElement>('#party-guests-label');
const partyAddress = $<HTMLElement>('#party-address');
const showQrButtons = [$<HTMLButtonElement>('#show-qr')];
const endParty = $<HTMLButtonElement>('#end-party');
const guestsEmpty = $<HTMLElement>('#guests-empty');
const enterTracks = createEntranceTracker();
const enterQueue = createEntranceTracker();
const enterGuests = createEntranceTracker();

const connection = connect({
  onState: (next) => {
    state = next;
    render();
  },
  onTracks: (next) => {
    tracks = next;
    render();
  },
  onConnection: (connected) => {
    swapText(connectionText, connected ? 'Party is live' : 'Reconnecting');
    liveDot.classList.toggle('offline', !connected);
  },
});

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const songName = (track: string) => track.replace(/\.[^.]+$/, '');

/** Reads the length from the file's header without downloading the whole song. */
function loadDuration(track: string) {
  if (durations.has(track)) return;
  durations.set(track, 0);
  const probe = new Audio();
  probe.preload = 'metadata';
  probe.addEventListener('loadedmetadata', () => {
    durations.set(track, Number.isFinite(probe.duration) ? probe.duration * 1000 : 0);
    renderPosition();
  }, { once: true });
  probe.src = `/audio/${encodeURIComponent(track)}`;
}

function currentPosition(): number {
  const offset = connection.clockOffset();
  if (!state) return 0;
  return state.playing && offset !== null ? performance.now() + offset - state.startAt : state.position;
}

function setFill(slider: HTMLInputElement) {
  const share = (Number(slider.value) - Number(slider.min)) / (Number(slider.max) - Number(slider.min));
  slider.style.setProperty('--fill', `${(share * 100).toFixed(2)}%`);
}

function renderPosition() {
  if (!state?.track) return;
  const length = durations.get(state.track) ?? 0;
  duration.textContent = length ? formatTime(length) : '–:––';
  seek.disabled = !length || state.live;
  if (seeking) return;
  const position = Math.min(currentPosition(), length || Infinity);
  elapsed.textContent = formatTime(position);
  seek.value = String(length ? Math.round((position / length) * SEEK_STEPS) : 0);
  setFill(seek);
}

function playerMessage(current: PlayState): string {
  if (current.live) return 'Sharing phone audio';
  if (!current.track) return 'No song';
  return current.playing ? 'Now playing' : 'Paused';
}

function shareMessage(current: PlayState): string {
  if (current.liveSilent) return 'No sound is reaching Huddle. Play something, or this app may block sharing.';
  if (current.live) return 'Open your music app and press play. Don\'t use the volume buttons here, or the music may play twice.';
  return 'Plays other apps on every guest phone. Some apps block this.';
}

function renderPlayer(current: PlayState) {
  const sharing = shareMode || current.live;
  modeSongs.setAttribute('aria-pressed', String(!sharing));
  modeShare.setAttribute('aria-pressed', String(sharing));
  modeGroup.classList.toggle('second', sharing);
  if (songControls.hidden !== sharing) revealIn(sharing ? shareControls : songControls);
  songControls.hidden = sharing;
  shareControls.hidden = !sharing;

  swapText(playerStatus, playerMessage(current));
  swapText(trackName, current.live ? 'Phone audio' : current.track ? songName(current.track) : 'Add a song to start', { blur: true });
  playButton.classList.toggle('is-playing', current.playing);
  playButton.setAttribute('aria-label', current.playing ? 'Pause' : 'Play');
  playButton.disabled = !current.track || current.live;
  restartButton.disabled = !current.track || current.live;
  nextButton.disabled = current.queue.length === 0 || current.live;
  swapText(shareButton, current.live ? 'Stop sharing' : 'Start sharing');
  shareButton.classList.toggle('primary', !current.live);
  shareButton.classList.toggle('secondary', current.live);
  swapText(shareStatus, shareMessage(current));

  if (!adjustingVolume) {
    volume.value = String(Math.round(current.volume * 100));
    volumeValue.textContent = `${volume.value}%`;
    setFill(volume);
  }
  if (current.track) loadDuration(current.track);
  renderPosition();
}

function dragHandle(track: string): HTMLButtonElement {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'drag-handle';
  handle.setAttribute('aria-label', `Move ${track}. Use the up and down arrow keys`);
  handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" /></svg>';
  return handle;
}

function renderQueue(current: PlayState) {
  queueEmpty.hidden = current.queue.length > 0;
  if (isDraggingQueue()) return;
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-index]')?.dataset.key;
  queueList.replaceChildren(...enterQueue(current.queue.map((track, index) => {
    const item = document.createElement('li');
    item.className = 'queue-row';
    item.dataset.index = String(index);
    item.dataset.key = `${track}#${current.queue.slice(0, index).filter((other) => other === track).length}`;
    const name = document.createElement('p');
    name.className = 'track-name';
    name.textContent = songName(track);
    const remove = rowButton('Remove', `Remove ${track} from the queue`, () => {
      leaveThen(item, () => connection.send({ type: 'dequeue', index }));
    });
    item.append(dragHandle(track), name, remove);
    return [item.dataset.key, item];
  })));
  if (focused) queueList.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"] .drag-handle`)?.focus();
}

function referenceGuest(current: PlayState): Guest | undefined {
  return current.guestList.filter((guest) => HOST_DEVICES.includes(guest.device)).at(-1);
}

function calibrationTargets(current: PlayState): Guest[] {
  const reference = referenceGuest(current);
  return current.guestList.filter((guest) => guest !== reference);
}

function render() {
  if (!state) return;
  const others = calibrationTargets(state).length;
  swapText(guestCount, others ? `${others} ${others === 1 ? 'guest' : 'guests'}` : 'No guests yet');
  swapText(partyGuests, String(others));
  partyGuestsLabel.textContent = others === 1 ? 'guest listening' : 'guests listening';
  guestsEmpty.hidden = others > 0;
  renderPlayer(state);
  renderQueue(state);

  trackList.replaceChildren(...enterTracks(tracks.map((track) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'track';
    button.textContent = songName(track);
    button.setAttribute('aria-current', String(track === state?.track));
    button.addEventListener('click', () => connection.send({ type: 'select', track }));
    const add = rowButton('Queue', `Add ${track} to the queue`, () => connection.send({ type: 'enqueue', track }));
    return [track, row(button, add)];
  })));

  const reference = referenceGuest(state);
  guestList.replaceChildren(...enterGuests(state.guestList.map((guest) => {
    const name = document.createElement('p');
    name.className = 'track-name';
    name.textContent = guest === reference
      ? `This ${guest.device === 'Laptop' ? 'laptop' : 'phone'} (timing reference)`
      : `${guest.name} · ${guest.device}`;
    if (guest === reference) return [String(guest.id), row(name)];
    const button = rowButton('Calibrate', `Calibrate ${guest.name}`, () => void calibrateOne(guest));
    button.disabled = calibrating || state!.live;
    return [String(guest.id), row(name, button)];
  })));
  calibrateAllButton.disabled = calibrating || state.live || calibrationTargets(state).length === 0;
  if (!sheet.hidden && !calibrating) drawPlacement(placement, calibrationTargets(state), calibrationStatuses);
}

/** Picked files can arrive without an extension, so it is recovered from the file type. */
function uploadName(file: File): string {
  if (/\.[a-z0-9]+$/i.test(file.name)) return file.name;
  return `${file.name || 'Song'}${AUDIO_EXTENSIONS[file.type] ?? '.mp3'}`;
}

function row(...children: HTMLElement[]): HTMLElement {
  const element = document.createElement('div');
  element.className = 'row';
  element.append(...children);
  return element;
}

function rowButton(label: string, description: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary small';
  button.textContent = label;
  button.setAttribute('aria-label', description);
  button.addEventListener('click', onClick);
  return button;
}

type CalibrationOutcome = { ok: boolean; message: string };

/** Calibrates one guest while every guest shows the full-volume reminder. */
async function runCalibration(guest: Guest): Promise<CalibrationOutcome> {
  const reference = state && referenceGuest(state);
  if (!reference) {
    return { ok: false, message: 'Open the guest page in another tab on this laptop and tap Join first.' };
  }
  if (state?.playing) connection.send({ type: 'pause' });
  connection.send({ type: 'calibration-status', active: true, guestId: guest.id });
  try {
    const result = await calibrateGuest(connection, reference.id, guest.id);
    const measured = `Heard ${result.runsHeard} of 3 runs, ${result.spreadMs.toFixed(1)} ms apart.`;
    if (result.errorMs === null) return { ok: false, message: `Couldn't hear ${guest.name}. ${measured}` };
    if (!result.steady) return { ok: false, message: `${guest.name}'s readings disagreed, so nothing changed. ${measured}` };
    return { ok: true, message: `${guest.name} moved by ${(-result.errorMs).toFixed(0)} ms. ${measured}` };
  } catch (failure) {
    console.error(failure);
    return { ok: false, message: 'Calibration needs microphone access on the host.' };
  }
}

async function calibrateOne(guest: Guest) {
  calibrating = true;
  render();
  calibrateStatus.textContent = `Listening to ${guest.name}. Keep the room quiet for about 30 seconds.`;
  const outcome = await runCalibration(guest);
  connection.send({ type: 'calibration-status', active: false, guestId: null });
  calibrateStatus.textContent = outcome.message;
  calibrating = false;
  render();
}

function openSheet() {
  if (!state) return;
  calibrationStatuses = new Map();
  sheet.classList.remove('running');
  sheetStart.hidden = false;
  sheetStart.disabled = false;
  sheetClose.textContent = 'Close';
  sheetHint.hidden = false;
  const count = calibrationTargets(state).length;
  swapText(sheetStatus, `${count} ${count === 1 ? 'phone' : 'phones'} to calibrate. Ready when you are.`);
  drawPlacement(placement, calibrationTargets(state), calibrationStatuses);
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add('open'));
  sheetStart.focus();
}

function closeSheet() {
  if (calibrating) {
    stopAfterCurrent = true;
    swapText(sheetStatus, 'Stopping after this phone…');
    return;
  }
  sheet.classList.remove('open');
  sheet.addEventListener('transitionend', () => {
    if (!sheet.classList.contains('open')) sheet.hidden = true;
  }, { once: true });
  calibrateAllButton.focus();
}

/** Calibrates every guest one by one, skipping any that fail. */
async function calibrateAll() {
  if (!state) return;
  const targets = calibrationTargets(state);
  calibrating = true;
  stopAfterCurrent = false;
  sheet.classList.add('running');
  sheetStart.hidden = true;
  sheetHint.hidden = true;
  sheetClose.textContent = 'Stop';
  render();
  let succeeded = 0;
  for (const [index, guest] of targets.entries()) {
    if (stopAfterCurrent) break;
    calibrationStatuses.set(guest.id, 'active');
    drawPlacement(placement, targets, calibrationStatuses);
    swapText(sheetStatus, `Listening to ${guest.name} (${index + 1} of ${targets.length})`);
    const outcome = await runCalibration(guest);
    calibrationStatuses.set(guest.id, outcome.ok ? 'done' : 'failed');
    if (outcome.ok) succeeded++;
    drawPlacement(placement, targets, calibrationStatuses);
  }
  connection.send({ type: 'calibration-status', active: false, guestId: null });
  calibrating = false;
  sheet.classList.remove('running');
  sheetClose.textContent = 'Done';
  swapText(sheetStatus, succeeded === targets.length
    ? `All ${succeeded} phones are calibrated.`
    : `${succeeded} of ${targets.length} phones calibrated. Move the others closer, turn them up and try again.`);
  sheetStart.hidden = false;
  swapText(sheetStart, 'Run again');
  render();
}

function setShareMode(sharing: boolean) {
  shareMode = sharing;
  if (!sharing && state?.live) window.ReactNativeWebView?.postMessage('stop-sharing');
  if (state) renderPlayer(state);
}

enableQueueDrag(queueList, (from, to) => connection.send({ type: 'move', from, to }));

playButton.addEventListener('click', () => connection.send({ type: state?.playing ? 'pause' : 'play' }));
restartButton.addEventListener('click', () => connection.send({ type: 'restart' }));
nextButton.addEventListener('click', () => connection.send({ type: 'next' }));
modeSongs.addEventListener('click', () => setShareMode(false));
modeShare.addEventListener('click', () => setShareMode(true));
shareButton.addEventListener('click', () => {
  window.ReactNativeWebView?.postMessage(state?.live ? 'stop-sharing' : 'start-sharing');
});
helpButton.addEventListener('click', () => window.ReactNativeWebView?.postMessage('show-intro'));
calibrateAllButton.addEventListener('click', openSheet);
sheetStart.addEventListener('click', () => void calibrateAll());
sheetClose.addEventListener('click', closeSheet);
sheet.querySelector('.sheet-scrim')!.addEventListener('click', closeSheet);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !sheet.hidden) closeSheet();
});

seek.addEventListener('input', () => {
  seeking = true;
  const length = state?.track ? durations.get(state.track) ?? 0 : 0;
  elapsed.textContent = formatTime((Number(seek.value) / SEEK_STEPS) * length);
  setFill(seek);
});
seek.addEventListener('change', () => {
  const length = state?.track ? durations.get(state.track) ?? 0 : 0;
  connection.send({ type: 'seek', position: (Number(seek.value) / SEEK_STEPS) * length });
  seeking = false;
});

volume.addEventListener('input', () => {
  adjustingVolume = true;
  volumeValue.textContent = `${volume.value}%`;
  setFill(volume);
  if (performance.now() - lastVolumeSend > VOLUME_SEND_MS) {
    lastVolumeSend = performance.now();
    connection.send({ type: 'volume', level: Number(volume.value) / 100 });
  }
});
volume.addEventListener('change', () => {
  connection.send({ type: 'volume', level: Number(volume.value) / 100 });
  adjustingVolume = false;
});

upload.addEventListener('change', async () => {
  const file = upload.files?.[0];
  if (!file) return;
  const name = uploadName(file);
  uploadStatus.textContent = `Adding ${name}`;
  uploadLabel.classList.add('busy');
  try {
    const response = await fetch(`/api/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'x-huddle-upload': '1' },
      body: file,
    });
    uploadStatus.textContent = response.ok ? `Added ${name}` : await response.text();
  } catch {
    uploadStatus.textContent = 'Upload failed. Check that Huddle is still running.';
  }
  upload.value = '';
  uploadLabel.classList.remove('busy');
});

/** Re-plays the entrance on a block that just became visible. */
function revealIn(element: HTMLElement) {
  element.classList.remove('enter');
  void element.offsetWidth;
  element.classList.add('enter');
}

/** Ending drops every guest, so it takes a deliberate hold rather than a tap. */
function enableHoldToEnd(button: HTMLButtonElement, onConfirm: () => void) {
  const release = () => button.classList.remove('holding');
  button.addEventListener('pointerdown', () => button.classList.add('holding'));
  button.addEventListener('pointerup', release);
  button.addEventListener('pointerleave', release);
  button.addEventListener('pointercancel', release);
  button.querySelector('.hold-fill')!.addEventListener('transitionend', () => {
    if (!button.classList.contains('holding')) return;
    release();
    onConfirm();
  });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onConfirm();
    }
  });
}

/** Moves the song slider every frame while playing, so progress glides instead of ticking. */
function tickPosition() {
  if (state?.playing && !document.hidden) renderPosition();
  requestAnimationFrame(tickPosition);
}

async function loadInfo() {
  const info: { url: string; qr: string } = await (await fetch('/api/info')).json();
  partyAddress.textContent = info.url;
  qr.innerHTML = info.qr;
  guestLink.href = info.url;
  guestLink.textContent = info.url;
}

// In the app, the big QR code lives on the Listen tab instead.
invite.hidden = inApp;
modeGroup.hidden = !inApp;
helpButton.hidden = !inApp || view === 'music';
document.body.dataset.view = view ?? 'all';
void loadInfo();
partyCard.hidden = !inApp;
for (const button of showQrButtons) {
  button.hidden = !inApp;
  button.addEventListener('click', () => window.ReactNativeWebView?.postMessage('show-listen'));
}
enableHoldToEnd(endParty, () => window.ReactNativeWebView?.postMessage('end-party'));
requestAnimationFrame(tickPosition);
setInterval(renderPosition, 1000);
