/** Rows in the list carry data-index, and each has a .drag-handle button. */
type MoveHandler = (from: number, to: number) => void;

const LIFT_SCALE = 1.02;

let dragging = false;

/** Queue re-renders would drop the row under the finger, so they wait until the drop. */
export const isDraggingQueue = () => dragging;

/**
 * Drag a row by its handle: it follows the finger 1:1 from where it was grabbed, and the
 * other rows spring aside to show where it will land.
 */
export function enableQueueDrag(list: HTMLElement, onMove: MoveHandler) {
  list.addEventListener('pointerdown', (event) => {
    const handle = (event.target as HTMLElement).closest<HTMLElement>('.drag-handle');
    const row = handle?.closest<HTMLElement>('[data-index]');
    if (!handle || !row) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);

    const rows = [...list.querySelectorAll<HTMLElement>('[data-index]')];
    const from = rows.indexOf(row);
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    const step = row.getBoundingClientRect().height + gap;
    const startY = event.clientY;
    let target = from;
    dragging = true;
    row.classList.add('dragging');

    const move = (moveEvent: PointerEvent) => {
      const offset = moveEvent.clientY - startY;
      row.style.transform = `translateY(${offset}px) scale(${LIFT_SCALE})`;
      target = Math.max(0, Math.min(rows.length - 1, Math.round(from + offset / step)));
      rows.forEach((other, index) => {
        if (other === row) return;
        const shift = index > from && index <= target ? -step : index < from && index >= target ? step : 0;
        other.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };

    const drop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', drop);
      handle.removeEventListener('pointercancel', drop);
      row.classList.remove('dragging');
      // Settle into the new slot; the re-render that follows lands in the same place.
      row.style.transform = target === from ? '' : `translateY(${(target - from) * step}px)`;
      dragging = false;
      if (target !== from) onMove(from, target);
    };

    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', drop);
    handle.addEventListener('pointercancel', drop);
  });

  list.addEventListener('keydown', (event) => {
    const handle = (event.target as HTMLElement).closest<HTMLElement>('.drag-handle');
    const index = Number(handle?.closest<HTMLElement>('[data-index]')?.dataset.index);
    if (!handle || Number.isNaN(index)) return;
    const count = list.querySelectorAll('[data-index]').length;
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : index;
    if (to === index || to < 0 || to >= count) return;
    event.preventDefault();
    onMove(index, to);
  });
}
