/**
 * Bottom sheets: a dimmed backdrop and a panel that rises from the bottom edge. The panel
 * follows the finger when dragged down from its top, and a quick flick is enough to close
 * it, so it feels physical rather than scripted.
 *
 * Markup: <div class="sheet-layer" hidden><div class="scrim"></div><section class="sheet">…</section></div>
 */
const DISMISS_SHARE = 0.25;
/** px per ms; a flick faster than this closes regardless of distance. */
const DISMISS_VELOCITY = 0.11;
const DRAG_SLOP = 6;

const open: Sheet[] = [];

/**
 * Inside the app, a sheet only covers this web page; the app dims its own status bar and tab
 * island in step, so the whole screen darkens as one.
 */
function tellApp() {
  window.ReactNativeWebView?.postMessage(open.length ? 'dim:on' : 'dim:off');
}

declare global {
  interface Window {
    huddleCloseSheet?: () => void;
  }
}
/** The app calls this when its dimmed area is tapped. */
window.huddleCloseSheet = () => open.at(-1)?.close();

export type Sheet = { open: () => void; close: () => void; isOpen: () => boolean };

export function createSheet(layer: HTMLElement, options: { onClose?: () => void; canClose?: () => boolean } = {}): Sheet {
  const panel = layer.querySelector<HTMLElement>('.sheet')!;
  let returnFocus: HTMLElement | null = null;

  const sheet: Sheet = {
    isOpen: () => !layer.hidden && layer.classList.contains('open'),
    open() {
      if (sheet.isOpen()) return;
      returnFocus = document.activeElement as HTMLElement | null;
      layer.hidden = false;
      panel.style.transform = '';
      void layer.offsetWidth;
      layer.classList.add('open');
      open.push(sheet);
      tellApp();
      panel.querySelector<HTMLElement>('[autofocus], button:not(:disabled)')?.focus({ preventScroll: true });
    },
    close() {
      if (!sheet.isOpen() || options.canClose?.() === false) return;
      layer.classList.remove('open');
      panel.style.transform = '';
      open.splice(open.indexOf(sheet), 1);
      tellApp();
      const finish = () => {
        if (!layer.classList.contains('open')) layer.hidden = true;
      };
      panel.addEventListener('transitionend', finish, { once: true });
      setTimeout(finish, 400);
      returnFocus?.focus({ preventScroll: true });
      options.onClose?.();
    },
  };

  layer.querySelector('.scrim')?.addEventListener('click', () => sheet.close());

  // Drag to dismiss, from anywhere on the sheet that isn't a control, while scrolled to the top.
  panel.addEventListener('pointerdown', (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('button, input, a, label, select, textarea, .no-drag') || panel.scrollTop > 0) return;
    const startY = event.clientY;
    const startTime = performance.now();
    let dragging = false;
    let offset = 0;

    const move = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientY - startY;
      if (!dragging && Math.abs(delta) < DRAG_SLOP) return;
      if (!dragging) {
        dragging = true;
        panel.setPointerCapture(moveEvent.pointerId);
        panel.classList.add('dragging');
      }
      // Pulling up past the top meets growing resistance instead of a wall.
      offset = delta > 0 ? delta : -Math.sqrt(-delta) * 2;
      panel.style.transform = `translateY(${offset}px)`;
    };
    const end = () => {
      panel.removeEventListener('pointermove', move);
      panel.removeEventListener('pointerup', end);
      panel.removeEventListener('pointercancel', end);
      if (!dragging) return;
      panel.classList.remove('dragging');
      const velocity = offset / (performance.now() - startTime);
      if (offset > panel.offsetHeight * DISMISS_SHARE || velocity > DISMISS_VELOCITY) sheet.close();
      else panel.style.transform = '';
    };
    panel.addEventListener('pointermove', move);
    panel.addEventListener('pointerup', end);
    panel.addEventListener('pointercancel', end);
  });

  return sheet;
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') open.at(-1)?.close();
});
