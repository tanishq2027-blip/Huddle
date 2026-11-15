import { requireNativeModule } from 'expo';

type HuddleServerModule = {
  /** Starts the local server and returns the address guests should open. */
  start(): string;
  stop(): void;
  /** Asks Android for permission, then streams other apps' audio to guests. */
  startSharing(): void;
  stopSharing(): void;
  /** Status and navigation bar heights in dp; zero until the window is attached. */
  systemInsets(): { top: number; bottom: number };
  setTorch(on: boolean): void;
  /** Runs the app at the screen's top refresh rate (120 Hz where available). */
  preferHighRefreshRate(): void;
  /** Full brightness for this app only, for the light show. */
  setFullBrightness(on: boolean): void;
};

export default requireNativeModule<HuddleServerModule>('HuddleServer');
