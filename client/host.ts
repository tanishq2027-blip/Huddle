import type { Guest, PlayState } from '../shared/protocol.ts';
import { PROFILES } from '../shared/calibration.ts';
import type { CalibrationProfile } from '../shared/calibration.ts';
import { hasNext } from '../shared/playlist.ts';
import { calibrateGuest } from './calibrate.ts';
import { connect, HOST_DEVICES } from './connection.ts';
import { icons } from './icons.ts';
import { createEntranceTracker, leaveThen, swapText } from './motion.ts';
import { drawPlacement } from './placement.ts';
import type { CalibrationStatus } from './placement.ts';
import { enableQueueDrag, isDraggingQueue } from './queue-drag.ts';
import { createSheet } from './sheet.ts';
import { initTheme, onThemeChange, setTheme, toggleTheme } from './theme.ts';
import type { ThemeChoice } from './theme.ts';
import { flushToast, showToast } from './toast.ts';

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
const PROFILE_KEY = 'huddle-sync-profile';
/** A queue row swiped this far (share of its width), or flicked, is removed. */
const SWIPE_SHARE = 0.3;
const SWIPE_VELOCITY = 0.11;
/** Pastel tiles for songs and friends, picked by name so each keeps its colour. */
const TINTS = 4;
const inApp = Boolean(window.ReactNativeWebView);
/** In the app, Music and Party are separate tabs showing parts of this page. */
const view = new URLSearchParams(location.search).get('view') ?? 'all';

initTheme();

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const qr = $<HTMLElement>('#qr');
const guestLink = $<HTMLAnchorElement>('#guest-link');
const copyLink = $<HTMLButtonElement>('#copy-link');
const guestCount = $<HTMLElement>('#guests');
const connectionText = $<HTMLElement>('#connection');
const liveDot = $<HTMLElement>('#live-dot');
const themeToggle = $<HTMLButtonElement>('#theme-toggle');
const modeGroup = $<HTMLElement>('#mode');
const modeSongs = $<HTMLButtonElement>('#mode-songs');
const modeShare = $<HTMLButtonElement>('#mode-share');
const playerStatus = $<HTMLElement>('#player-status');
const trackName = $<HTMLElement>('#track');
const trackMeta = $<HTMLElement>('#track-meta');
const art = $<HTMLElement>('#art');
const artLetter = $<HTMLElement>('#art-letter');
const artImage = $<HTMLImageElement>('#art-image');
const queueSection = $<HTMLElement>('#queue-section');
const librarySection = $<HTMLElement>('#library-section');
const qrBig = $<HTMLElement>('#qr-big');
const qrLink = $<HTMLElement>('#qr-link');
const songControls = $<HTMLElement>('#song-controls');
const shareControls = $<HTMLElement>('#share-controls');
const elapsed = $<HTMLElement>('#elapsed');
const duration = $<HTMLElement>('#duration');
const seek = $<HTMLInputElement>('#seek');
const playButtons = [$<HTMLButtonElement>('#play'), $<HTMLButtonElement>('#deck-play')];
const previousButtons = [$<HTMLButtonElement>('#previous'), $<HTMLButtonElement>('#deck-previous')];
const nextButtons = [$<HTMLButtonElement>('#next'), $<HTMLButtonElement>('#deck-next')];
const deck = $<HTMLElement>('#deck');
const deckOpen = $<HTMLButtonElement>('#deck-open');
const deckTitle = $<HTMLElement>('#deck-title');
const deckSub = $<HTMLElement>('#deck-sub');
const deckFill = $<HTMLElement>('#deck-fill');
const shareButton = $<HTMLButtonElement>('#share');
const shareStatus = $<HTMLElement>('#share-status');
const volume = $<HTMLInputElement>('#volume');
const volumeValue = $<HTMLOutputElement>('#volume-value');
const hostTrim = $<HTMLInputElement>('#host-trim');
const hostTrimValue = $<HTMLOutputElement>('#host-trim-value');
const queueList = $<HTMLElement>('#queue');
const queueEmpty = $<HTMLElement>('#queue-empty');
const queueHint = $<HTMLElement>('#queue-hint');
const trackList = $<HTMLElement>('#tracks');
const tracksEmpty = $<HTMLElement>('#tracks-empty');
const guestList = $<HTMLElement>('#guest-list');
const friendCount = $<HTMLElement>('#friend-count');
const guestsEmpty = $<HTMLElement>('#guests-empty');
const calibrateAllButton = $<HTMLButtonElement>('#calibrate-all');
const calibrateStatus = $<HTMLElement>('#calibrate-status');
const upload = $<HTMLInputElement>('#upload');
const uploadLabel = upload.closest<HTMLElement>('label')!;
const uploadStatus = $<HTMLElement>('#upload-status');
const songMenu = $<HTMLElement>('#song-menu');
const calibrationLayer = $<HTMLElement>('#calibration-sheet');
const sheetHint = $<HTMLElement>('#sheet-hint');
const sheetStatus = $<HTMLElement>('#sheet-status');
const sheetStart = $<HTMLButtonElement>('#sheet-start');
const sheetClose = $<HTMLButtonElement>('#sheet-close');
const placement = $<SVGSVGElement>('#placement');
const syncMode = $<HTMLElement>('#sync-mode');
const modeQuick = $<HTMLButtonElement>('#mode-quick');
const modeDeep = $<HTMLButtonElement>('#mode-deep');
const syncDefault = $<HTMLElement>('#sync-default');
const themeChoiceGroup = $<HTMLElement>('#theme-choice');
const endParty = $<HTMLButtonElement>('#end-party');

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
const sizes = new Map<string, number>();
/** Last calibration result per friend, shown in the Party list. */
const syncStatus = new Map<number, CalibrationStatus>();
/** Songs removed but still inside their Undo window; deleted for real when it closes. */
const pendingRemoval = new Set<string>();
const enterTracks = createEntranceTracker();
const enterQueue = createEntranceTracker();
const enterGuests = createEntranceTracker();

const playerSheet = createSheet($<HTMLElement>('#player-layer'));
const qrSheet = createSheet($<HTMLElement>('#qr-layer'), {
  onClose: () => window.ReactNativeWebView?.postMessage('bright-off'),
});
const settingsSheet = createSheet($<HTMLElement>('#settings-layer'));
const calibrationSheet = createSheet(calibrationLayer, {
  canClose: () => {
    if (!calibrating) return true;
    stopAfterCurrent = true;
    swapText(sheetStatus, 'Stopping after this phone…');
    return false;
  },
});

const connection = connect({
  onState: (next) => {
    if (state?.live && !next.live) connection.resync();
    state = next;
    render();
  },
  onTracks: (next) => {
    tracks = next;
    render();
  },
  onConnection: (connected) => {
    swapText(connectionText, connected ? 'Live' : 'Reconnecting');
    liveDot.classList.toggle('offline', !connected);
  },
});

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const songName = (track: string) => track.replace(/\.[^.]+$/, '');
const initial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '♪').toUpperCase();
const tintOf = (name: string) => [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TINTS;
const visibleTracks = () => tracks.filter((track) => !pendingRemoval.has(track));

/** Reads the length from the file's header without downloading the whole song. */
function loadDuration(track: string) {
  if (durations.has(track)) return;
  durations.set(track, 0);
  const probe = new Audio();
  probe.preload = 'metadata';
  probe.addEventListener('loadedmetadata', () => {
    durations.set(track, Number.isFinite(probe.duration) ? probe.duration * 1000 : 0);
    renderPosition();
    if (state) renderTrackMeta(state);
  }, { once: true });
  probe.src = `/audio/${encodeURIComponent(track)}`;
  fetch(`/api/track-size?name=${encodeURIComponent(track)}`)
    .then((response) => (response.ok ? response.json() : null))
    .then((info: { size: number } | null) => {
      if (info) sizes.set(track, info.size);
      if (state) renderTrackMeta(state);
    })
    .catch(() => {});
}

const formatOf = (track: string) => track.split('.').pop()?.toUpperCase() ?? '';

/** Rounds to the bitrate people know (128, 320) when the estimate is close. */
function bitrateOf(track: string): string {
  const size = sizes.get(track);
  const length = durations.get(track);
  if (!size || !length) return '';
  const kbps = (size * 8) / length;
  const common = [96, 128, 160, 192, 256, 320].find((rate) => Math.abs(rate - kbps) / rate < 0.08);
  return `${common ?? Math.round(kbps)} kbps`;
}

function renderTrackMeta(current: PlayState) {
  if (current.live) trackMeta.textContent = 'Live from this phone';
  else if (!current.track) trackMeta.textContent = '';
  else trackMeta.textContent = [formatOf(current.track), bitrateOf(current.track)].filter(Boolean).join(' · ');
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
  if (!state) return;
  if (!state.track || state.live) {
    deckFill.style.transform = 'scaleX(0)';
    return;
  }
  const length = durations.get(state.track) ?? 0;
  const position = Math.min(currentPosition(), length || Infinity);
  deckFill.style.transform = `scaleX(${length ? Math.min(1, position / length).toFixed(4) : 0})`;
  if (state.playing) deckSub.textContent = length ? `${formatTime(position)} / ${formatTime(length)}` : 'Playing';
  duration.textContent = length ? formatTime(length) : '–:––';
  seek.disabled = !length;
  if (seeking) return;
  elapsed.textContent = formatTime(position);
  seek.value = String(length ? Math.round((position / length) * SEEK_STEPS) : 0);
  setFill(seek);
}

function playerMessage(current: PlayState): string {
  if (current.live) return 'Sharing phone audio';
  if (!current.track) return 'Nothing playing';
  return current.playing ? 'Now playing' : 'Paused';
}

function shareMessage(current: PlayState): string {
  if (current.liveSilent) return 'No sound is reaching Huddle. Play something, or this app may block sharing.';
  if (current.live) return 'Open your music app and press play. Avoid this phone\'s volume buttons, or the music may play twice.';
  return 'Plays other apps on every friend\'s phone. Some apps block this.';
}

function renderPlayer(current: PlayState) {
  const sharing = shareMode || current.live;
  modeSongs.setAttribute('aria-pressed', String(!sharing));
  modeShare.setAttribute('aria-pressed', String(sharing));
  modeGroup.classList.toggle('second', sharing);
  shareControls.hidden = !sharing;
  queueSection.hidden = sharing;
  librarySection.hidden = sharing;
  songControls.hidden = current.live;

  const title = current.live ? 'Phone audio' : current.track ? songName(current.track) : 'Add a song to start';
  swapText(playerStatus, playerMessage(current));
  swapText(trackName, title, { blur: true });
  swapText(deckTitle, title, { blur: true });
  if (!current.playing || current.live || !current.track) deckSub.textContent = current.track || current.live ? playerMessage(current) : 'Nothing playing';
  const letter = current.live ? '◉' : current.track ? initial(songName(current.track)) : '♪';
  artLetter.textContent = letter;
  showArt(current.live ? null : current.track);
  art.classList.toggle('playing', current.playing || current.live);
  deck.classList.toggle('playing', current.playing || current.live);
  renderTrackMeta(current);

  const canPlay = Boolean(current.track) && !current.live;
  for (const button of playButtons) {
    button.classList.toggle('is-playing', current.playing);
    button.setAttribute('aria-label', current.playing ? 'Pause' : 'Play');
    button.disabled = !canPlay;
  }
  for (const button of previousButtons) button.disabled = !canPlay;
  for (const button of nextButtons) button.disabled = !canPlay || !hasNext(current, visibleTracks());

  swapText(shareButton, current.live ? 'Stop sharing' : 'Start sharing');
  shareButton.classList.toggle('primary', !current.live);
  shareButton.classList.toggle('secondary', current.live);
  swapText(shareStatus, shareMessage(current));
  if (document.activeElement !== hostTrim) {
    hostTrim.value = String(current.hostTrim);
    renderTrim();
  }
  if (!adjustingVolume) {
    volume.value = String(Math.round(current.volume * 100));
    volumeValue.textContent = `${volume.value}%`;
    setFill(volume);
  }
  if (current.track) loadDuration(current.track);
  renderPosition();
}

function iconButton(icon: string, label: string, onClick: (button: HTMLButtonElement) => void, className = 'icon-button'): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.innerHTML = icon;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', () => onClick(button));
  return button;
}

const artUrl = (track: string) => `/api/art?name=${encodeURIComponent(track)}`;
/** Songs whose file has no embedded cover, so the letter tile is used without asking again. */
const noArt = new Set<string>();

/** A song's embedded cover when it has one; otherwise its first letter on a palette tint. */
function tile(name: string, current: boolean, track?: string): HTMLElement {
  const element = document.createElement('span');
  element.className = `tile tint-${tintOf(name)}`;
  element.classList.toggle('current', current);
  element.setAttribute('aria-hidden', 'true');
  element.textContent = initial(name);
  if (track && !noArt.has(track)) {
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.src = artUrl(track);
    image.addEventListener('load', () => element.classList.add('has-art'), { once: true });
    image.addEventListener('error', () => {
      noArt.add(track);
      image.remove();
    }, { once: true });
    element.append(image);
  }
  return element;
}

let artFor: string | null = null;
function showArt(track: string | null) {
  if (track === artFor) return;
  artFor = track;
  art.classList.remove('has-art');
  artImage.hidden = true;
  if (!track || noArt.has(track)) return;
  artImage.onload = () => {
    if (artFor !== track) return;
    artImage.hidden = false;
    art.classList.add('has-art');
  };
  artImage.onerror = () => noArt.add(track);
  artImage.src = artUrl(track);
}

function textBlock(title: string, caption?: string): HTMLElement {
  const block = document.createElement('span');
  block.className = 'row-text';
  const name = document.createElement('span');
  name.className = 'row-title';
  name.textContent = title;
  block.append(name);
  if (caption) {
    const small = document.createElement('span');
    small.className = 'row-caption';
    small.textContent = caption;
    block.append(small);
  }
  return block;
}

/** Three small bars on the playing song, so you can spot it in the list. */
function equalizer(): HTMLElement {
  const bars = document.createElement('span');
  bars.className = 'eq';
  bars.setAttribute('aria-hidden', 'true');
  bars.innerHTML = '<i></i><i></i><i></i>';
  return bars;
}

function removeFromQueue(item: HTMLElement, index: number, track: string) {
  leaveThen(item, () => {
    connection.send({ type: 'dequeue', index });
    showToast(`Removed “${songName(track)}” from Up next`, {
      action: 'Undo',
      onAction: () => {
        connection.send({ type: 'enqueue', track });
        const last = (state?.queue.length ?? 0);
        if (index < last) connection.send({ type: 'move', from: last, to: index });
      },
    });
  });
}

function renderQueue(current: PlayState) {
  const queue = current.queue;
  queueEmpty.hidden = queue.length > 0;
  queueHint.hidden = queue.length < 2;
  if (isDraggingQueue()) return;
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-index]')?.dataset.key;
  queueList.replaceChildren(...enterQueue(queue.map((track, index) => {
    const item = document.createElement('li');
    item.className = 'row queue-row swipe-row';
    item.dataset.leftLabel = 'Remove';
    item.dataset.index = String(index);
    item.dataset.track = track;
    item.dataset.key = `${track}#${queue.slice(0, index).filter((other) => other === track).length}`;
    const handle = iconButton(icons.grip, `Move ${songName(track)}. Use the up and down arrow keys`, () => {}, 'icon-button drag-handle');
    const remove = iconButton(icons.close, `Remove ${songName(track)} from Up next`, () => removeFromQueue(item, index, track));
    item.append(handle, tile(songName(track), false, track), textBlock(songName(track)), remove);
    return [item.dataset.key, item];
  })));
  if (focused) queueList.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"] .drag-handle`)?.focus();
}

function renderLibrary(current: PlayState) {
  const shown = visibleTracks();
  tracksEmpty.hidden = shown.length > 0;
  trackList.replaceChildren(...enterTracks(shown.map((track) => {
    const playing = track === current.track && !current.live;
    const item = document.createElement('li');
    item.className = 'row track-row swipe-row';
    item.classList.toggle('current', playing);
    item.dataset.track = track;
    item.dataset.rightLabel = 'Add to Up next';
    item.dataset.leftLabel = 'Remove';
    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'row-main';
    main.setAttribute('aria-current', String(playing));
    const length = durations.get(track);
    main.append(tile(songName(track), playing, track), textBlock(songName(track), [formatOf(track), length ? formatTime(length) : ''].filter(Boolean).join(' · ')));
    if (playing && current.playing) main.append(equalizer());
    main.addEventListener('click', () => {
      if (playing) playerSheet.open();
      else connection.send({ type: 'select', track });
    });
    const more = iconButton(icons.more, `More for ${songName(track)}`, (button) => openSongMenu(button, track, item));
    item.append(main, more);
    return [track, item];
  })));
}

function referenceGuest(current: PlayState): Guest | undefined {
  return current.guestList.filter((guest) => HOST_DEVICES.includes(guest.device)).at(-1);
}

function calibrationTargets(current: PlayState): Guest[] {
  const reference = referenceGuest(current);
  return current.guestList.filter((guest) => guest !== reference);
}

function renderFriends(current: PlayState) {
  const others = calibrationTargets(current).length;
  swapText(guestCount, others ? `${others} ${others === 1 ? 'friend' : 'friends'}` : 'No friends yet');
  friendCount.textContent = others ? String(others) : '';
  guestsEmpty.hidden = others > 0;
  const reference = referenceGuest(current);
  guestList.replaceChildren(...enterGuests(current.guestList.map((guest) => {
    const item = document.createElement('li');
    item.className = 'row friend-row';
    const isReference = guest === reference;
    const avatar = tile(isReference ? 'You' : guest.name, false);
    avatar.classList.add('avatar');
    const chip = document.createElement('span');
    chip.className = 'chip';
    if (isReference) {
      chip.textContent = 'Reference';
      item.append(avatar, textBlock(guest.device === 'Laptop' ? 'This laptop' : 'This phone', 'Everyone syncs to this one'), chip);
      return [String(guest.id), item];
    }
    const status = syncStatus.get(guest.id);
    chip.textContent = status === 'done' ? 'In sync' : status === 'failed' ? 'Try again' : status === 'active' ? 'Listening…' : 'Not synced';
    chip.classList.toggle('ok', status === 'done');
    chip.classList.toggle('warn', status === 'failed');
    const sync = document.createElement('button');
    sync.type = 'button';
    sync.className = 'pill-button small';
    sync.textContent = 'Sync';
    sync.setAttribute('aria-label', `Sync ${guest.name}`);
    sync.disabled = calibrating || current.live;
    sync.addEventListener('click', () => void calibrateOne(guest));
    item.append(avatar, textBlock(guest.name, guest.device), chip, sync);
    return [String(guest.id), item];
  })));
  calibrateAllButton.disabled = calibrating || current.live || others === 0;
  if (calibrationSheet.isOpen() && !calibrating) drawPlacement(placement, calibrationTargets(current), calibrationStatuses);
}

function render() {
  if (!state) return;
  liveDot.classList.toggle('playing', state.playing || state.live);
  renderPlayer(state);
  renderQueue(state);
  renderLibrary(state);
  renderFriends(state);
}

/* ---------- Song menu ---------- */

let menuTrack: string | null = null;
let menuRow: HTMLElement | null = null;

function openSongMenu(trigger: HTMLElement, track: string, row: HTMLElement) {
  menuTrack = track;
  menuRow = row;
  const box = trigger.getBoundingClientRect();
  songMenu.hidden = false;
  const height = songMenu.offsetHeight;
  const below = box.bottom + 6 + height < innerHeight - deck.offsetHeight - 24;
  songMenu.style.top = `${below ? box.bottom + 6 : box.top - height - 6}px`;
  songMenu.style.right = `${Math.max(12, innerWidth - box.right)}px`;
  // Grows out of the button that opened it.
  songMenu.style.transformOrigin = below ? 'top right' : 'bottom right';
  songMenu.classList.remove('open');
  void songMenu.offsetWidth;
  songMenu.classList.add('open');
  songMenu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
}

function closeSongMenu() {
  if (songMenu.hidden) return;
  songMenu.classList.remove('open');
  songMenu.hidden = true;
  menuTrack = null;
}

function removeFromLibrary(track: string, row: HTMLElement | null) {
  const commit = () => {
    connection.send({ type: 'remove-track', track });
  };
  const hide = () => {
    pendingRemoval.add(track);
    render();
    showToast(`Removed “${songName(track)}”`, {
      action: 'Undo',
      onAction: () => {
        pendingRemoval.delete(track);
        render();
      },
      onExpire: () => {
        commit();
        pendingRemoval.delete(track);
      },
    });
  };
  if (row) leaveThen(row, hide);
  else hide();
}

songMenu.addEventListener('click', (event) => {
  const action = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.action;
  const track = menuTrack;
  const row = menuRow;
  closeSongMenu();
  if (!track || !action) return;
  if (action === 'play') connection.send({ type: 'select', track });
  if (action === 'queue') {
    connection.send({ type: 'enqueue', track });
    showToast(`Added “${songName(track)}” to Up next`);
  }
  if (action === 'remove') removeFromLibrary(track, row);
});
document.addEventListener('pointerdown', (event) => {
  if (!songMenu.hidden && !songMenu.contains(event.target as Node)) closeSongMenu();
}, true);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeSongMenu();
});
addEventListener('scroll', closeSongMenu, { passive: true });
addEventListener('pagehide', flushToast);

/* ---------- Swipe songs: right adds to Up next, left removes ---------- */

type SwipeActions = { right?: (row: HTMLElement) => void; left?: (row: HTMLElement) => void };

/**
 * The row follows the finger 1:1 once the gesture is clearly sideways; the action label
 * underneath lights up once it is far enough, and a quick flick is enough too.
 */
/** The lift after a swipe must not also count as a tap on the song. */
let ignoreClicksUntil = 0;

function enableSwipe(list: HTMLElement, actions: SwipeActions) {
  list.addEventListener('click', (click) => {
    if (performance.now() < ignoreClicksUntil) click.stopPropagation();
  }, { capture: true });
  list.addEventListener('pointerdown', (event) => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>('.swipe-row');
    if (!row || target.closest('.drag-handle, .icon-button')) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const startTime = performance.now();
    let offset = 0;
    let swiping = false;

    const allowed = (dx: number) => (dx > 0 ? Boolean(actions.right) : Boolean(actions.left));
    const move = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!swiping) {
        if (Math.abs(dy) > 10) return end();
        if (Math.abs(dx) < 10) return;
        swiping = true;
        row.setPointerCapture(moveEvent.pointerId);
        row.classList.add('swiping');
      }
      // A direction without an action meets growing resistance instead of a wall.
      offset = allowed(dx) ? dx : Math.sign(dx) * Math.sqrt(Math.abs(dx)) * 2;
      row.style.setProperty('--dx', `${offset}px`);
      row.dataset.dir = offset > 0 ? 'right' : 'left';
      row.classList.toggle('armed', allowed(dx) && Math.abs(offset) > row.offsetWidth * SWIPE_SHARE);
    };
    const end = () => {
      row.removeEventListener('pointermove', move);
      row.removeEventListener('pointerup', end);
      row.removeEventListener('pointercancel', end);
      if (!swiping) return;
      ignoreClicksUntil = performance.now() + 350;
      row.classList.remove('swiping');
      const velocity = Math.abs(offset) / (performance.now() - startTime);
      const fired = row.classList.contains('armed') || (velocity > SWIPE_VELOCITY && allowed(offset));
      row.classList.remove('armed');
      if (fired && offset < 0) {
        actions.left?.(row);
        return;
      }
      if (fired && offset > 0) actions.right?.(row);
      row.style.setProperty('--dx', '0px');
      setTimeout(() => delete row.dataset.dir, 300);
    };
    row.addEventListener('pointermove', move);
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', end);
  });
}

/* ---------- Calibration ---------- */

type CalibrationOutcome = { ok: boolean; message: string };

let syncProfile: CalibrationProfile = 'quick';

function setSyncProfile(profile: CalibrationProfile) {
  syncProfile = profile;
  try {
    localStorage.setItem(PROFILE_KEY, profile);
  } catch {
    // Not remembered, still used.
  }
  for (const group of [syncMode, syncDefault]) {
    group.classList.toggle('second', profile === 'deep');
    group.querySelectorAll('button').forEach((button, index) => {
      button.setAttribute('aria-pressed', String((index === 1) === (profile === 'deep')));
    });
  }
}

async function runCalibration(guest: Guest, profile: CalibrationProfile): Promise<CalibrationOutcome> {
  const reference = state && referenceGuest(state);
  if (!reference) {
    return { ok: false, message: 'Open the guest page in another tab on this laptop and tap Join first.' };
  }
  if (state?.playing) connection.send({ type: 'pause' });
  connection.send({ type: 'calibration-status', active: true, guestId: guest.id });
  try {
    const result = await calibrateGuest(connection, reference.id, guest.id, profile);
    const runs = PROFILES[profile].runs;
    const measured = `Heard ${result.runsHeard} of ${runs} checks, ${result.spreadMs.toFixed(1)} ms apart.`;
    if (result.errorMs === null) {
      const advice = profile === 'quick' ? ' If it sounds far off, try Deep in Settings.' : '';
      return { ok: false, message: `Couldn't hear ${guest.name}. ${measured}${advice}` };
    }
    if (!result.steady) {
      const advice = profile === 'quick' ? ' Try again, or use Deep.' : '';
      return { ok: false, message: `${guest.name}'s readings disagreed, so nothing changed. ${measured}${advice}` };
    }
    if (result.inSync) {
      return { ok: true, message: `${guest.name} is already in sync, within ${Math.abs(result.errorMs).toFixed(0)} ms.` };
    }
    return { ok: true, message: `${guest.name} moved by ${(-result.errorMs).toFixed(0)} ms and is in sync.` };
  } catch (failure) {
    console.error(failure);
    return { ok: false, message: 'Syncing needs microphone access on this phone.' };
  }
}

async function calibrateOne(guest: Guest) {
  calibrating = true;
  calibrateStatus.textContent = `Listening to ${guest.name}. Keep the room quiet for a few seconds.`;
  syncStatus.set(guest.id, 'active');
  render();
  const outcome = await runCalibration(guest, syncProfile);
  syncStatus.set(guest.id, outcome.ok ? 'done' : 'failed');
  connection.send({ type: 'calibration-status', active: false, guestId: null });
  calibrateStatus.textContent = outcome.message;
  calibrating = false;
  render();
}

function openCalibration() {
  if (!state) return;
  calibrationStatuses = new Map();
  calibrationLayer.classList.remove('running');
  sheetStart.hidden = false;
  sheetStart.disabled = false;
  sheetStart.textContent = 'Start';
  sheetClose.textContent = 'Close';
  sheetHint.hidden = false;
  syncMode.hidden = false;
  const count = calibrationTargets(state).length;
  sheetStatus.textContent = `${count} ${count === 1 ? 'phone' : 'phones'} to sync.`;
  drawPlacement(placement, calibrationTargets(state), calibrationStatuses);
  calibrationSheet.open();
}

/** Syncs every friend one by one, skipping any that fail. */
async function calibrateAll() {
  if (!state) return;
  const targets = calibrationTargets(state);
  calibrating = true;
  stopAfterCurrent = false;
  calibrationLayer.classList.add('running');
  sheetStart.hidden = true;
  sheetHint.hidden = true;
  syncMode.hidden = true;
  const profile = syncProfile;
  sheetClose.textContent = 'Stop';
  render();
  let succeeded = 0;
  for (const [index, guest] of targets.entries()) {
    if (stopAfterCurrent) break;
    calibrationStatuses.set(guest.id, 'active');
    drawPlacement(placement, targets, calibrationStatuses);
    swapText(sheetStatus, `Listening to ${guest.name} · ${index + 1} of ${targets.length}`);
    const outcome = await runCalibration(guest, profile);
    calibrationStatuses.set(guest.id, outcome.ok ? 'done' : 'failed');
    syncStatus.set(guest.id, outcome.ok ? 'done' : 'failed');
    if (outcome.ok) succeeded++;
    drawPlacement(placement, targets, calibrationStatuses);
  }
  connection.send({ type: 'calibration-status', active: false, guestId: null });
  calibrating = false;
  calibrationLayer.classList.remove('running');
  sheetClose.textContent = 'Done';
  swapText(sheetStatus, succeeded === targets.length
    ? `All ${succeeded} ${succeeded === 1 ? 'phone is' : 'phones are'} in sync.`
    : `${succeeded} of ${targets.length} in sync. Move the others closer, turn them up and try again.`);
  sheetStart.hidden = false;
  syncMode.hidden = false;
  sheetStart.textContent = 'Run again';
  render();
}

/* ---------- Controls ---------- */

function setShareMode(sharing: boolean) {
  shareMode = sharing;
  if (!sharing && state?.live) window.ReactNativeWebView?.postMessage('stop-sharing');
  if (state) renderPlayer(state);
}

function renderTrim() {
  const ms = Number(hostTrim.value);
  hostTrimValue.textContent = `${ms > 0 ? '+' : ''}${ms} ms`;
  setFill(hostTrim);
}

function renderThemeChoice(choice: ThemeChoice) {
  const order: ThemeChoice[] = ['system', 'light', 'dark'];
  themeChoiceGroup.style.setProperty('--index', String(order.indexOf(choice)));
  themeChoiceGroup.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === choice));
  });
}

modeQuick.addEventListener('click', () => setSyncProfile('quick'));
modeDeep.addEventListener('click', () => setSyncProfile('deep'));
syncDefault.addEventListener('click', (event) => {
  const profile = (event.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.profile;
  if (profile === 'quick' || profile === 'deep') setSyncProfile(profile);
});
themeChoiceGroup.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  const choice = button?.dataset.themeChoice as ThemeChoice | undefined;
  if (!button || !choice) return;
  const box = button.getBoundingClientRect();
  setTheme(choice, { x: box.left + box.width / 2, y: box.top + box.height / 2 });
});
onThemeChange(renderThemeChoice);
themeToggle.addEventListener('click', () => toggleTheme(themeToggle));
$<HTMLButtonElement>('#open-settings').addEventListener('click', () => settingsSheet.open());
$<HTMLButtonElement>('#how-it-works').addEventListener('click', () => {
  settingsSheet.close();
  window.ReactNativeWebView?.postMessage('show-intro');
});

enableQueueDrag(queueList, (from, to) => connection.send({ type: 'move', from, to }));
enableSwipe(queueList, {
  left: (row) => removeFromQueue(row, Number(row.dataset.index), row.dataset.track ?? ''),
});
enableSwipe(trackList, {
  right: (row) => {
    const track = row.dataset.track!;
    connection.send({ type: 'enqueue', track });
    showToast(`Added “${songName(track)}” to Up next`);
  },
  left: (row) => removeFromLibrary(row.dataset.track!, row),
});

for (const button of playButtons) button.addEventListener('click', () => connection.send({ type: state?.playing ? 'pause' : 'play' }));
for (const button of previousButtons) button.addEventListener('click', () => connection.send({ type: 'previous' }));
for (const button of nextButtons) button.addEventListener('click', () => connection.send({ type: 'next' }));
deckOpen.addEventListener('click', () => playerSheet.open());
modeSongs.addEventListener('click', () => setShareMode(false));
modeShare.addEventListener('click', () => setShareMode(true));
shareButton.addEventListener('click', () => {
  window.ReactNativeWebView?.postMessage(state?.live ? 'stop-sharing' : 'start-sharing');
});
calibrateAllButton.addEventListener('click', openCalibration);
$<HTMLButtonElement>('#qr-open').addEventListener('click', () => {
  qrBig.innerHTML = qr.innerHTML;
  qrSheet.open();
  window.ReactNativeWebView?.postMessage('bright-on');
});
$<HTMLButtonElement>('#qr-close').addEventListener('click', () => qrSheet.close());
sheetStart.addEventListener('click', () => void calibrateAll());
sheetClose.addEventListener('click', () => calibrationSheet.close());
copyLink.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(guestLink.href);
    showToast('Link copied');
  } catch {
    getSelection()?.selectAllChildren(guestLink);
    showToast('Select the link and copy it');
  }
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

hostTrim.addEventListener('input', () => {
  renderTrim();
  connection.send({ type: 'host-trim', ms: Number(hostTrim.value) });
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

/** Picked files can arrive without an extension, so it is recovered from the file type. */
function uploadName(file: File): string {
  if (/\.[a-z0-9]+$/i.test(file.name)) return file.name;
  return `${file.name || 'Song'}${AUDIO_EXTENSIONS[file.type] ?? '.mp3'}`;
}

upload.addEventListener('change', async () => {
  const file = upload.files?.[0];
  if (!file) return;
  const name = uploadName(file);
  uploadStatus.textContent = `Adding ${songName(name)}…`;
  uploadLabel.classList.add('busy');
  try {
    const response = await fetch(`/api/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'x-huddle-upload': '1' },
      body: file,
    });
    uploadStatus.textContent = '';
    if (response.ok) showToast(`Added “${songName(name)}”`);
    else uploadStatus.textContent = await response.text();
  } catch {
    uploadStatus.textContent = 'Upload failed. Check that Huddle is still running.';
  }
  upload.value = '';
  uploadLabel.classList.remove('busy');
});

/** Ending drops every friend, so it takes a deliberate hold rather than a tap. */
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

/** Moves the progress every frame while playing, so it glides instead of ticking. */
function tickPosition() {
  if (state?.playing && !document.hidden) renderPosition();
  requestAnimationFrame(tickPosition);
}

async function loadInfo() {
  const info: { url: string; qr: string } = await (await fetch('/api/info')).json();
  qr.innerHTML = info.qr;
  guestLink.href = info.url;
  guestLink.textContent = info.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  qrLink.textContent = guestLink.textContent;
}

document.body.dataset.view = view;
document.body.classList.toggle('in-app', inApp);
modeGroup.hidden = !inApp;
$<HTMLButtonElement>('#how-it-works').hidden = !inApp;
try {
  const saved = localStorage.getItem(PROFILE_KEY);
  setSyncProfile(saved === 'deep' ? 'deep' : 'quick');
} catch {
  setSyncProfile('quick');
}
void loadInfo();
enableHoldToEnd(endParty, () => window.ReactNativeWebView?.postMessage('end-party'));
endParty.closest<HTMLElement>('.end-section')!.hidden = !inApp;
requestAnimationFrame(tickPosition);
setInterval(renderPosition, 1000);
