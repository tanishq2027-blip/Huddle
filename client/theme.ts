/**
 * Light and dark appearance. Inside the app, the native shell owns the choice and pushes
 * it into every page (window.huddleSetTheme); in a browser it is remembered locally.
 * Switching plays a circular reveal from the button that was pressed.
 */
export type ThemeChoice = 'system' | 'light' | 'dark';
type Resolved = 'light' | 'dark';

const KEY = 'huddle-theme';
const REVEAL_MS = 460;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const META_COLORS: Record<Resolved, string> = { light: '#F5F2FD', dark: '#000000' };

declare global {
  interface Window {
    __huddleTheme?: ThemeChoice;
    /** The phone's own light or dark setting, sent by the app (a WebView may not see it). */
    __huddleSystem?: Resolved;
    huddleSetTheme?: (choice: ThemeChoice) => void;
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<(choice: ThemeChoice) => void>();
let choice: ThemeChoice = 'system';

function readStored(): ThemeChoice {
  if (window.__huddleTheme) return window.__huddleTheme;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // Storage can be blocked; the system setting is a fine default.
  }
  return 'system';
}

const systemTheme = (): Resolved => window.__huddleSystem ?? (darkQuery.matches ? 'dark' : 'light');
export const resolvedTheme = (): Resolved => (choice === 'system' ? systemTheme() : choice);
export const themeChoice = () => choice;

function apply() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META_COLORS[theme]);
}

/**
 * Changes the theme. `from` is the point the reveal grows out of (usually the toggle);
 * `fromApp` means the native shell sent it, so it is not echoed back.
 */
export function setTheme(next: ThemeChoice, from?: { x: number; y: number }, fromApp = false) {
  const before = resolvedTheme();
  choice = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not saved, still applied.
  }
  if (!fromApp) window.ReactNativeWebView?.postMessage(`theme:${next}`);
  for (const listener of listeners) listener(next);
  if (resolvedTheme() === before && document.documentElement.dataset.theme === before) return;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || !from || reduced || document.hidden) {
    apply();
    return;
  }
  const radius = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
  document.startViewTransition(apply).ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${radius}px at ${from.x}px ${from.y}px)`] },
      { duration: REVEAL_MS, easing: EASE_OUT, pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
}

/** Flips between light and dark, revealing from the pressed button. */
export function toggleTheme(button: HTMLElement) {
  const box = button.getBoundingClientRect();
  setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark', { x: box.left + box.width / 2, y: box.top + box.height / 2 });
}

export function onThemeChange(listener: (choice: ThemeChoice) => void) {
  listeners.add(listener);
  listener(choice);
}

export function initTheme() {
  choice = readStored();
  apply();
  darkQuery.addEventListener('change', () => {
    if (choice === 'system') apply();
  });
  window.huddleSetTheme = (next) => setTheme(next, undefined, true);
}
