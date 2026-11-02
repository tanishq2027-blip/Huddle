const SPRING = 'linear(0, 0.18 6%, 0.5 15%, 0.8 27%, 0.95 40%, 1.01 55%, 1.005 75%, 1)';
const SWAP_MS = 320;
const SWAP_BLUR_PX = 4;
/** Exits are quicker than entrances: the system is responding, not presenting. */
const EXIT_MS = 180;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Changes text with a short rise, so updates read as continuous rather than a jump.
 * Large text also clears from a slight blur, which melts the old words into the new.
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
    { duration: SWAP_MS, easing: SPRING },
  );
}

/** Plays a short exit, then runs the action, so a removed row leaves instead of vanishing. */
export function leaveThen(element: HTMLElement, action: () => void) {
  const frames = reducedMotion()
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-16px) scale(0.98)' }];
  element.animate(frames, { duration: EXIT_MS, easing: EASE_OUT, fill: 'forwards' }).finished.then(action, action);
}

/** Marks only rows that weren't on screen, so re-renders don't replay their entrance. */
export function createEntranceTracker() {
  let shown = new Set<string>();
  return (rows: Array<[string, HTMLElement]>) => {
    const keys = new Set(rows.map(([key]) => key));
    for (const [key, row] of rows) {
      if (!shown.has(key)) row.classList.add('enter');
    }
    shown = keys;
    return rows.map(([, row]) => row);
  };
}
