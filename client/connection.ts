import { bestOffset, makeSample } from '../shared/clock.ts';
import type { ClockSample } from '../shared/clock.ts';
import type { CalibrationProfile, CalibrationRole, ClientMessage, PlayState, ServerMessage } from '../shared/protocol.ts';

const MAX_SAMPLES = 16;
const BURST_PINGS = 10;
const BURST_INTERVAL_MS = 100;
const STEADY_INTERVAL_MS = 2000;
const RECONNECT_MS = 1000;
const CONNECT_TIMEOUT_MS = 5000;
/** Phones often lose Wi-Fi without the socket ever reporting a close. */
const SILENCE_LIMIT_MS = 6000;

type Handlers = {
  onState: (state: PlayState) => void;
  onTracks: (tracks: string[]) => void;
  onConnection: (connected: boolean) => void;
  onCalibrate?: (startAt: number, role: CalibrationRole, profile: CalibrationProfile) => void;
  onAdjust?: (deltaMs: number) => void;
  onWelcome?: (guestId: number) => void;
  onLiveAudio?: (packet: ArrayBuffer) => void;
};

export const HOST_DEVICES = ['Laptop', 'Host phone'];

export function deviceName(): string {
  if (new URLSearchParams(location.search).has('autojoin')) return 'Host phone';
  if (/iPhone/.test(navigator.userAgent)) return 'iPhone';
  if (/iPad/.test(navigator.userAgent)) return 'iPad';
  if (/Android/.test(navigator.userAgent)) return 'Android phone';
  return 'Laptop';
}

export type Connection = {
  send: (message: ClientMessage) => void;
  /** Add this to performance.now() to get server time; null until measured. */
  clockOffset: () => number | null;
  /** Throws away clock readings taken under heavy traffic and measures afresh. */
  resync: () => void;
};

export function connect(handlers: Handlers): Connection {
  let socket: WebSocket;
  let samples: ClockSample[] = [];
  let pingTimer = 0;
  let lastHeard = 0;

  const send = (message: ClientMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  const reconnect = () => {
    socket.onclose = null;
    socket.close();
    clearTimeout(pingTimer);
    handlers.onConnection(false);
    window.setTimeout(open, RECONNECT_MS);
  };

  const pingLoop = (sent: number) => {
    if (performance.now() - lastHeard > SILENCE_LIMIT_MS) {
      reconnect();
      return;
    }
    send({ type: 'ping', clientTime: performance.now() });
    const delay = sent < BURST_PINGS ? BURST_INTERVAL_MS : STEADY_INTERVAL_MS;
    pingTimer = window.setTimeout(() => pingLoop(sent + 1), delay);
  };

  const open = () => {
    const attempt = new WebSocket(`ws://${location.host}/ws`);
    socket = attempt;
    socket.binaryType = 'arraybuffer';
    const connectTimer = window.setTimeout(() => {
      if (attempt.readyState === WebSocket.CONNECTING) reconnect();
    }, CONNECT_TIMEOUT_MS);
    socket.onopen = () => {
      clearTimeout(connectTimer);
      // The server may have restarted, which would invalidate old clock readings.
      samples = [];
      lastHeard = performance.now();
      send({ type: 'hello' });
      handlers.onConnection(true);
      pingLoop(0);
    };
    socket.onclose = () => {
      clearTimeout(connectTimer);
      reconnect();
    };
    socket.onmessage = (event) => {
      lastHeard = performance.now();
      if (event.data instanceof ArrayBuffer) {
        handlers.onLiveAudio?.(event.data);
        return;
      }
      const message: ServerMessage = JSON.parse(event.data);
      if (message.type === 'pong') {
        samples.push(makeSample(message.clientTime, message.serverTime, performance.now()));
        samples = samples.slice(-MAX_SAMPLES);
      } else if (message.type === 'state') {
        handlers.onState(message.state);
      } else if (message.type === 'tracks') {
        handlers.onTracks(message.tracks);
      } else if (message.type === 'calibrate') {
        handlers.onCalibrate?.(message.startAt, message.role, message.profile ?? 'deep');
      } else if (message.type === 'welcome') {
        handlers.onWelcome?.(message.guestId);
      } else {
        handlers.onAdjust?.(message.deltaMs);
      }
    };
  };

  open();
  const resync = () => {
    samples = [];
    clearTimeout(pingTimer);
    if (socket.readyState === WebSocket.OPEN) pingLoop(0);
  };

  return { send, clockOffset: () => bestOffset(samples), resync };
}
