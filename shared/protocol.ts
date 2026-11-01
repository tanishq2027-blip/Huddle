export type Guest = { id: number; name: string; device: string };
export type CalibrationRole = 'reference' | 'target';

export type PlayState = {
  track: string | null;
  playing: boolean;
  /** Server time (ms) at which position 0 of the track plays. */
  startAt: number;
  /** Position (ms) to resume from while paused. */
  position: number;
  guests: number;
  guestList: Guest[];
  queue: string[];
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
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'restart' }
  | { type: 'calibrate'; guestId: number; startAt: number; role: CalibrationRole }
  | { type: 'adjust'; guestId: number; deltaMs: number };

export type ServerMessage =
  | { type: 'pong'; clientTime: number; serverTime: number }
  | { type: 'state'; state: PlayState }
  | { type: 'tracks'; tracks: string[] }
  | { type: 'calibrate'; startAt: number; role: CalibrationRole }
  | { type: 'adjust'; deltaMs: number };
