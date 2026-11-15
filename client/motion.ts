/** Small, consistent motion: quick ease-out entrances, quicker exits, opacity-only when reduced. */
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const SWAP_MS = 260;
const SWAP_BLUR_PX = 4;
const LEAVE_MS = 220;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Changes text with a short rise. Titles also clear from a slight blur, which melts the old
 * words into the new instead of showing two states swapping.
 */
export function swapText(element: HTMLElement, text: string, options: { blur?: boolean } = {}) {
  if (element.textContent === text) return;
  element.textContent = text;
  if (reducedMotion()) {
    element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP_MS, easing: 'ease' });
    return;
  }
  const blur = options.blur ? `blur(${SWAP_BLUR_PX}px)` : 'none';
  element.animate(
    [{ opacity: 0, transform: 'translateY(6px)', filter: blur }, { opacity: 1, transform: 'none', filter: 'none' }],
    { duration: SWAP_MS, easing: EASE_OUT },
  );
}

/** Fades and collapses a row, then runs the action, so a removed item leaves instead of vanishing. */
export function leaveThen(element: HTMLElement, action: () => void) {
  if (reducedMotion()) {
    element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_MS, fill: 'forwards' }).finished.then(action, action);
    return;
  }
  const height = element.offsetHeight;
  element.style.overflow = 'hidden';
  element.animate(
    [
      { opacity: 1, transform: 'none', height: `${height}px` },
      { opacity: 0, transform: 'translateX(-12px)', height: `${height}px`, offset: 0.5 },
      { opacity: 0, transform: 'translateX(-12px)', height: '0px', marginBlock: '0px', paddingBlock: '0px' },
    ],
    { duration: LEAVE_MS * 1.6, easing: EASE_OUT, fill: 'forwards' },
  ).finished.then(action, action);
}

/** Marks only rows that weren't on screen, so re-renders don't replay their entrance. */
export function createEntranceTracker() {
  let shown = new Set<string>();
  return (rows: Array<[string, HTMLElement]>) => {
    const keys = new Set(rows.map(([key]) => key));
    rows.forEach(([key, row], index) => {
      if (shown.has(key)) return;
      row.classList.add('enter');
      row.style.setProperty('--stagger', `${Math.min(index, 8) * 40}ms`);
    });
    shown = keys;
    return rows.map(([, row]) => row);
  };
}
