import type { Guest, PlayState } from '../shared/protocol.ts';
import { calibrateGuest } from './calibrate.ts';
import { connect } from './connection.ts';

const qr = document.querySelector<HTMLElement>('#qr')!;
const guestLink = document.querySelector<HTMLAnchorElement>('#guest-link')!;
const guestCount = document.querySelector<HTMLElement>('#guests')!;
const connectionText = document.querySelector<HTMLElement>('#connection')!;
const trackName = document.querySelector<HTMLElement>('#track')!;
const elapsed = document.querySelector<HTMLElement>('#elapsed')!;
const playButton = document.querySelector<HTMLButtonElement>('#play')!;
const restartButton = document.querySelector<HTMLButtonElement>('#restart')!;
const trackList = document.querySelector<HTMLElement>('#tracks')!;
const nextButton = document.querySelector<HTMLButtonElement>('#next')!;
const queueList = document.querySelector<HTMLElement>('#queue')!;
const guestList = document.querySelector<HTMLElement>('#guest-list')!;
const calibrateStatus = document.querySelector<HTMLElement>('#calibrate-status')!;
const upload = document.querySelector<HTMLInputElement>('#upload')!;
const uploadStatus = document.querySelector<HTMLElement>('#upload-status')!;

let state: PlayState | null = null;
let tracks: string[] = [];
let calibrating = false;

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
    connectionText.textContent = connected ? 'Server connected' : 'Reconnecting';
  },
});

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function renderElapsed() {
  const offset = connection.clockOffset();
  if (!state) return;
  const position = state.playing && offset !== null
    ? performance.now() + offset - state.startAt
    : state.position;
  elapsed.textContent = formatTime(position);
}

function render() {
  if (!state) return;
  guestCount.textContent = `${state.guests} ${state.guests === 1 ? 'guest' : 'guests'}`;
  trackName.textContent = state.track?.replace(/\.[^.]+$/, '') ?? 'Add a song to start';
  playButton.textContent = state.playing ? 'Pause' : 'Play';
  playButton.disabled = !state.track;
  restartButton.disabled = !state.track;

  nextButton.disabled = state.queue.length === 0;

  trackList.replaceChildren(...tracks.map((track) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'track';
    button.textContent = track;
    button.setAttribute('aria-current', String(track === state?.track));
    button.addEventListener('click', () => connection.send({ type: 'select', track }));
    const add = rowButton('Queue', `Add ${track} to the queue`, () => connection.send({ type: 'enqueue', track }));
    return row(button, add);
  }));

  queueList.replaceChildren(...state.queue.map((track, index) => {
    const name = document.createElement('p');
    name.className = 'track-name';
    name.textContent = `${index + 1}. ${track}`;
    return row(name, rowButton('Remove', `Remove ${track} from the queue`, () => connection.send({ type: 'dequeue', index })));
  }));

  const reference = state.guestList.filter((guest) => guest.device === 'Laptop').at(-1);
  guestList.replaceChildren(...state.guestList.map((guest) => {
    const name = document.createElement('p');
    name.className = 'track-name';
    name.textContent = guest === reference
      ? `${guest.name} · ${guest.device} (timing reference)`
      : `${guest.name} · ${guest.device}`;
    if (guest === reference) return row(name);
    const button = rowButton('Calibrate', `Calibrate ${guest.name}`, () => void calibrate(reference?.id, guest));
    button.disabled = calibrating || state!.playing;
    return row(name, button);
  }));
  renderElapsed();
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

async function calibrate(referenceId: number | undefined, guest: Guest) {
  const { id, name } = guest;
  if (referenceId === undefined) {
    calibrateStatus.textContent = 'Open the guest page in another tab on this laptop and tap Join first.';
    return;
  }
  calibrating = true;
  render();
  calibrateStatus.textContent = `Listening to ${name}. Keep the room quiet for about 30 seconds.`;
  try {
    const result = await calibrateGuest(connection, referenceId, id);
    const measured = `Heard ${result.runsHeard} of 3 runs, ${result.spreadMs.toFixed(1)} ms apart.`;
    if (result.errorMs === null) calibrateStatus.textContent = `Couldn't hear both devices. ${measured}`;
    else if (!result.steady) calibrateStatus.textContent = `Readings disagreed, so nothing changed. ${measured}`;
    else calibrateStatus.textContent = `${name} moved by ${(-result.errorMs).toFixed(0)} ms. ${measured}`;
  } catch (failure) {
    console.error(failure);
    calibrateStatus.textContent = 'Calibration needs microphone access on this laptop.';
  }
  calibrating = false;
  render();
}

playButton.addEventListener('click', () => {
  connection.send({ type: state?.playing ? 'pause' : 'play' });
});

restartButton.addEventListener('click', () => connection.send({ type: 'restart' }));
nextButton.addEventListener('click', () => connection.send({ type: 'next' }));

upload.addEventListener('change', async () => {
  const file = upload.files?.[0];
  if (!file) return;
  uploadStatus.textContent = `Adding ${file.name}`;
  try {
    const response = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'x-huddle-upload': '1' },
      body: file,
    });
    uploadStatus.textContent = response.ok ? `Added ${file.name}` : await response.text();
  } catch {
    uploadStatus.textContent = 'Upload failed. Check that Huddle is still running.';
  }
  upload.value = '';
});

async function loadInfo() {
  const info: { url: string; qr: string } = await (await fetch('/api/info')).json();
  qr.innerHTML = info.qr;
  guestLink.href = info.url;
  guestLink.textContent = info.url;
}

void loadInfo();
setInterval(renderElapsed, 500);
