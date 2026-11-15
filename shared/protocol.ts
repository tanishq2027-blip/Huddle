import type { CalibrationProfile } from './calibration.ts';

export type Guest = { id: number; name: string; device: string };
export type CalibrationRole = 'reference' | 'target';
/** What the host's Vibe tab is doing: guests mirror the light show. */
export type VibeMode = 'lights' | 'torch' | 'nowplaying';
export type { CalibrationProfile } from './calibration.ts';

export type PlayState = {
  track: string | null;
  playing: boolean;
  /** Server time (ms) at which position 0 of the track plays. */
  startAt: number;
  /** Position (ms) to resume from while paused. */
  position: number;
  /** The host is streaming audio from other apps instead of playing a song. */
  live: boolean;
  liveSilent: boolean;
  /** Master volume from 0 to 1, applied on top of each phone's own volume. */
  volume: number;
  /** Extra delay (ms) for the host phone's own copy of shared audio. */
  hostTrim: number;
  vibe: VibeMode;
  calibration: { active: boolean; guestId: number | null };
  guests: number;
  guestList: Guest[];
  queue: string[];
  /** Songs played before the current one, oldest first. */
  history: string[];
};

export type ClientMessage =
  | { type: 'hello' }
  | { type: 'joined'; name: string; device: string }
  | { type: 'ping'; clientTime: number }
  | { type: 'ended'; track: string; duration: number }
  | { type: 'select'; track: string }
  | { type: 'enqueue'; track: string }
  | { type: 'dequeue'; index: number }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'remove-track'; track: string }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'restart' }
  | { type: 'seek'; position: number }
  | { type: 'move'; from: number; to: number }
  | { type: 'volume'; level: number }
  | { type: 'host-trim'; ms: number }
  | { type: 'vibe'; mode: VibeMode }
  | { type: 'calibration-status'; active: boolean; guestId: number | null }
  | { type: 'calibrate'; guestId: number; startAt: number; role: CalibrationRole; profile: CalibrationProfile }
  | { type: 'adjust'; guestId: number; deltaMs: number };

export type ServerMessage =
  | { type: 'pong'; clientTime: number; serverTime: number }
  | { type: 'state'; state: PlayState }
  | { type: 'tracks'; tracks: string[] }
  | { type: 'calibrate'; startAt: number; role: CalibrationRole; profile: CalibrationProfile }
  | { type: 'adjust'; deltaMs: number }
  | { type: 'welcome'; guestId: number };
