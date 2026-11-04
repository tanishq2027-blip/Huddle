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
};

export default requireNativeModule<HuddleServerModule>('HuddleServer');
