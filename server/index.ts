import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, Guest, PlayState, ServerMessage } from '../shared/protocol.ts';
import { goNext, goPrevious, removeTrack, select } from '../shared/playlist.ts';
import { forgetArtwork, readArtwork } from './artwork.ts';
import { createClickTrack } from './click-track.ts';

const PORT = Number(process.env.PORT ?? 8080);
/** Gives every guest time to receive the state and schedule the same start. */
const START_LEAD_MS = 2000;
const MAX_NAME_LENGTH = 20;
/** Removes guests whose phones vanished without closing the connection. */
const GUEST_SILENCE_LIMIT_MS = 15000;
const MUSIC_DIR = 'music';
const CLICK_TRACKS = [
  { name: 'Sync test clicks.wav', seconds: 60, sampleRate: 44100 },
  // Long enough to reveal slow drift; the low rate keeps it light on phones.
  { name: 'Sync test long (10 min).wav', seconds: 600, sampleRate: 11025 },
];
const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};
const STATIC_FILES: Record<string, [string, string]> = {
  '/': ['public/guest.html', 'text/html; charset=utf-8'],
  '/host': ['public/host.html', 'text/html; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/build/guest.js': ['public/build/guest.js', 'text/javascript; charset=utf-8'],
  '/build/host.js': ['public/build/host.js', 'text/javascript; charset=utf-8'],
  '/backdrop.png': ['public/backdrop.png', 'image/png'],
  '/fonts/sans-400.woff2': ['public/fonts/sans-400.woff2', 'font/woff2'],
  '/fonts/sans-500.woff2': ['public/fonts/sans-500.woff2', 'font/woff2'],
  '/fonts/sans-600.woff2': ['public/fonts/sans-600.woff2', 'font/woff2'],
  '/fonts/serif-italic.woff2': ['public/fonts/serif-italic.woff2', 'font/woff2'],
};

mkdirSync(MUSIC_DIR, { recursive: true });
for (const { name, seconds, sampleRate } of CLICK_TRACKS) {
  const path = join(MUSIC_DIR, name);
  if (!existsSync(path)) writeFileSync(path, createClickTrack(seconds, sampleRate));
}

function listTracks(): string[] {
  return readdirSync(MUSIC_DIR)
    .filter((name) => extname(name).toLowerCase() in AUDIO_TYPES)
    .sort((a, b) => a.localeCompare(b));
}

const now = () => performance.now();
const state: PlayState = {
  track: listTracks()[0] ?? null,
  playing: false,
  startAt: 0,
  position: 0,
  volume: 1,
  hostTrim: 0,
  vibe: 'nowplaying',
  calibration: { active: false, guestId: null },
  live: false,
  liveSilent: false,
  guests: 0,
  guestList: [],
  queue: [],
  history: [],
};

function lanAddresses(): string[] {
  const addresses = Object.entries(networkInterfaces())
    .filter(([name]) => !/vethernet|wsl|virtual|vmware|hyper-v|loopback/i.test(name))
    .flatMap(([, infos]) => infos ?? [])
    .filter((info) => info.family === 'IPv4' && !info.internal)
    .map((info) => info.address);
  return addresses.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
}

function guestUrl(): string {
  return `http://${lanAddresses()[0] ?? 'localhost'}:${PORT}/`;
}

function isLoopback(request: IncomingMessage): boolean {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '');
}

function send(response: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8') {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  response.end(body);
}

async function handleUpload(request: IncomingMessage, response: ServerResponse, url: URL) {
  const name = basename(url.searchParams.get('name') ?? '');
  // The custom header forces a CORS preflight, so other websites can't post here.
  if (!isLoopback(request) || !request.headers['x-huddle-upload']) return send(response, 403, 'Host only');
  if (!(extname(name).toLowerCase() in AUDIO_TYPES)) return send(response, 415, 'Use an MP3, M4A, AAC, WAV, FLAC or OGG file');
  await pipeline(request, createWriteStream(join(MUSIC_DIR, name)));
  forgetArtwork(join(MUSIC_DIR, name));
  broadcast({ type: 'tracks', tracks: listTracks() });
  send(response, 201, 'Added');
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (request.method === 'POST' && url.pathname === '/api/upload') {
    handleUpload(request, response, url).catch((error) => {
      console.error(error);
      if (!response.headersSent) send(response, 500, 'Upload failed');
    });
    return;
  }
  if (request.method === 'POST' && url.pathname === '/api/calibration-recording') {
    if (!isLoopback(request) || !request.headers['x-huddle-upload']) return send(response, 403, 'Host only');
    mkdirSync('debug', { recursive: true });
    const rate = Number(url.searchParams.get('rate')) || 0;
    pipeline(request, createWriteStream(join('debug', `calibration-${rate}.f32`)))
      .then(() => send(response, 201, 'Saved'))
      .catch(() => send(response, 500, 'Could not save'));
    return;
  }
  if (request.method !== 'GET') return send(response, 405, 'Method not allowed');
  if (url.pathname === '/api/info') {
    const link = guestUrl();
    QRCode.toString(link, { type: 'svg', margin: 1 })
      .then((qr) => send(response, 200, JSON.stringify({ url: link, qr }), 'application/json'))
      .catch(() => send(response, 500, 'Could not create the QR code'));
    return;
  }
  if (url.pathname === '/api/track-size') {
    const name = url.searchParams.get('name') ?? '';
    if (!listTracks().includes(name)) return send(response, 404, 'Not found');
    return send(response, 200, JSON.stringify({ size: statSync(join(MUSIC_DIR, name)).size }), 'application/json');
  }
  if (url.pathname === '/api/art') {
    const name = url.searchParams.get('name') ?? '';
    const artwork = listTracks().includes(name) ? readArtwork(join(MUSIC_DIR, name)) : null;
    if (!artwork) return send(response, 404, 'No artwork');
    response.writeHead(200, { 'content-type': artwork.type, 'cache-control': 'max-age=3600' });
    response.end(artwork.data);
    return;
  }
  if (url.pathname.startsWith('/audio/')) {
    const name = decodeURIComponent(url.pathname.slice('/audio/'.length));
    if (!listTracks().includes(name)) return send(response, 404, 'Not found');
    response.writeHead(200, {
      'content-type': AUDIO_TYPES[extname(name).toLowerCase()],
      'content-length': statSync(join(MUSIC_DIR, name)).size,
    });
    createReadStream(join(MUSIC_DIR, name)).pipe(response);
    return;
  }
  if (url.pathname === '/host' && !isLoopback(request)) {
    return send(response, 403, 'Open the host page on the laptop running Huddle.');
  }
  const file = STATIC_FILES[url.pathname];
  if (!file) return send(response, 404, 'Not found');
  response.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-store' });
  createReadStream(file[0]).on('error', () => response.destroy()).pipe(response);
});

const sockets = new WebSocketServer({ server, path: '/ws' });
const guests = new Map<WebSocket, Guest>();
let nextGuestId = 1;
const lastHeard = new Map<WebSocket, number>();

function uniqueName(name: string): string {
  const taken = new Set([...guests.values()].map((guest) => guest.name));
  let candidate = name;
  for (let copy = 2; taken.has(candidate); copy++) candidate = `${name} ${copy}`;
  return candidate;
}

function broadcast(message: ServerMessage) {
  const text = JSON.stringify(message);
  for (const client of sockets.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(text);
  }
}

function publishState() {
  state.guests = guests.size;
  state.guestList = [...guests.values()];
  broadcast({ type: 'state', state });
}

function startFrom(position: number) {
  state.position = position;
  state.startAt = now() + START_LEAD_MS - position;
  state.playing = true;
}

function pausedAt(position: number) {
  state.position = position;
  state.playing = false;
}

/** Moves to the next song (Up next first, then the library), or stops after the last one. */
function advance() {
  if (goNext(state, listTracks())) startFrom(0);
  else pausedAt(0);
}

function currentPosition(): number {
  return state.playing ? Math.max(0, now() - state.startAt) : state.position;
}

function sendToGuest(guestId: number, message: ServerMessage) {
  for (const [socket, guest] of guests) {
    if (guest.id === guestId) socket.send(JSON.stringify(message));
  }
}

function handleHostCommand(message: ClientMessage) {
  if (message.type === 'calibrate') {
    const { startAt, role, profile } = message;
    return sendToGuest(message.guestId, { type: 'calibrate', startAt, role, profile });
  }
  if (message.type === 'adjust') {
    return sendToGuest(message.guestId, { type: 'adjust', deltaMs: message.deltaMs });
  }
  if (message.type === 'select' && listTracks().includes(message.track)) {
    select(state, message.track);
    if (state.playing) startFrom(0);
    else pausedAt(0);
  } else if (message.type === 'enqueue' && listTracks().includes(message.track)) {
    state.queue.push(message.track);
  } else if (message.type === 'dequeue') {
    state.queue.splice(message.index, 1);
  } else if (message.type === 'next' && state.track && !state.live) {
    const wasPlaying = state.playing;
    if (!goNext(state, listTracks())) return;
    if (wasPlaying) startFrom(0);
    else pausedAt(0);
  } else if (message.type === 'previous' && state.track && !state.live) {
    const wasPlaying = state.playing;
    goPrevious(state, currentPosition());
    if (wasPlaying) startFrom(0);
    else pausedAt(0);
  } else if (message.type === 'remove-track' && listTracks().includes(message.track)) {
    const wasPlaying = state.playing;
    const outcome = removeTrack(state, message.track, listTracks());
    rmSync(join(MUSIC_DIR, basename(message.track)), { force: true });
    forgetArtwork(join(MUSIC_DIR, basename(message.track)));
    if (outcome === 'switched' && wasPlaying) startFrom(0);
    else if (outcome !== 'none') pausedAt(0);
    broadcast({ type: 'tracks', tracks: listTracks() });
  } else if (message.type === 'play' && state.track && !state.playing) {
    startFrom(state.position);
  } else if (message.type === 'pause' && state.playing) {
    pausedAt(Math.max(0, now() - state.startAt));
  } else if (message.type === 'seek' && state.track && !state.live) {
    const position = Math.max(0, message.position);
    if (state.playing) startFrom(position);
    else pausedAt(position);
  } else if (message.type === 'move') {
    const { from, to } = message;
    if (!state.queue[from] || !state.queue[to]) return;
    state.queue.splice(to, 0, ...state.queue.splice(from, 1));
  } else if (message.type === 'vibe' && ['lights', 'torch', 'nowplaying'].includes(message.mode)) {
    state.vibe = message.mode;
  } else if (message.type === 'host-trim') {
    state.hostTrim = Math.min(300, Math.max(-300, message.ms));
  } else if (message.type === 'volume') {
    state.volume = Math.min(1, Math.max(0, message.level));
  } else if (message.type === 'calibration-status') {
    state.calibration = { active: message.active, guestId: message.guestId };
  } else if (message.type === 'restart' && state.track) {
    startFrom(0);
  } else {
    return;
  }
  publishState();
}

sockets.on('connection', (socket, request) => {
  // Only pages served by this laptop may control playback.
  const canHost = isLoopback(request) && request.headers.origin === `http://${request.headers.host}`;

  socket.on('message', (data) => {
    lastHeard.set(socket, now());
    let message: ClientMessage;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (message.type === 'ping') {
      const reply: ServerMessage = { type: 'pong', clientTime: message.clientTime, serverTime: now() };
      socket.send(JSON.stringify(reply));
    } else if (message.type === 'hello') {
      socket.send(JSON.stringify({ type: 'tracks', tracks: listTracks() } satisfies ServerMessage));
      publishState();
    } else if (message.type === 'joined') {
      if (!guests.has(socket)) {
        const device = String(message.device).slice(0, 30);
        const name = uniqueName(String(message.name).trim().slice(0, MAX_NAME_LENGTH) || device);
        const id = nextGuestId++;
        guests.set(socket, { id, name, device });
        socket.send(JSON.stringify({ type: 'welcome', guestId: id } satisfies ServerMessage));
        console.log(`${name} joined (${request.socket.remoteAddress})`);
        publishState();
      }
    } else if (message.type === 'ended') {
      const finished = now() - state.startAt >= message.duration * 1000 - 1000;
      if (state.playing && message.track === state.track && finished) {
        advance();
        publishState();
      }
    } else if (canHost) {
      handleHostCommand(message);
    }
  });

  socket.on('close', (code) => {
    const guest = guests.get(socket);
    lastHeard.delete(socket);
    if (guest && guests.delete(socket)) {
      console.log(`${guest.name} disconnected (code ${code})`);
      publishState();
    }
  });
});

setInterval(() => {
  for (const socket of guests.keys()) {
    if (now() - (lastHeard.get(socket) ?? now()) > GUEST_SILENCE_LIMIT_MS) socket.terminate();
  }
}, GUEST_SILENCE_LIMIT_MS / 3);

server.listen(PORT, '0.0.0.0', async () => {
  const link = guestUrl();
  console.log(await QRCode.toString(link, { type: 'terminal', small: true }));
  console.log(`Guests: scan the QR code or open ${link}`);
  console.log(`Host:   open http://localhost:${PORT}/host on this laptop`);
  const others = lanAddresses().slice(1);
  if (others.length) console.log(`If that link fails, try: ${others.map((ip) => `http://${ip}:${PORT}/`).join('  ')}`);
});
