/**
 * One toast at a time, rising from above the floating player. A toast with an action
 * (Undo) runs `onExpire` when it leaves without being used; showing a new toast expires
 * the old one first, so nothing pending is ever lost.
 */
const SHOW_MS = 5000;

type Toast = { onAction?: () => void; onExpire?: () => void };

let current: Toast | null = null;
let timer = 0;
/** Time left on the visible toast; the clock stops while the page is hidden. */
let remaining = 0;
let startedAt = 0;
let element: HTMLElement | null = null;

function ensure(): HTMLElement {
  if (element) return element;
  element = document.createElement('div');
  element.className = 'toast';
  element.setAttribute('role', 'status');
  element.innerHTML = '<span class="toast-text"></span><button type="button" class="toast-action"></button>';
  element.querySelector('button')!.addEventListener('click', () => {
    const toast = current;
    current = null;
    hide();
    toast?.onAction?.();
  });
  document.body.append(element);
  return element;
}

function hide() {
  clearTimeout(timer);
  element?.classList.remove('visible');
}

function expire() {
  const toast = current;
  current = null;
  hide();
  toast?.onExpire?.();
}

export function showToast(text: string, options: { action?: string; onAction?: () => void; onExpire?: () => void } = {}) {
  if (current) expire();
  const toast = ensure();
  toast.querySelector('.toast-text')!.textContent = text;
  const action = toast.querySelector<HTMLButtonElement>('.toast-action')!;
  action.hidden = !options.action;
  action.textContent = options.action ?? '';
  current = { onAction: options.onAction, onExpire: options.onExpire };
  toast.classList.remove('visible');
  void toast.offsetWidth;
  toast.classList.add('visible');
  remaining = SHOW_MS;
  startTimer();
}

function startTimer() {
  clearTimeout(timer);
  startedAt = performance.now();
  timer = window.setTimeout(expire, remaining);
}

// An Undo must never run out while nobody can see it.
document.addEventListener('visibilitychange', () => {
  if (!current) return;
  if (document.hidden) {
    clearTimeout(timer);
    remaining = Math.max(1000, remaining - (performance.now() - startedAt));
  } else {
    startTimer();
  }
});

/** Commits anything pending, for example when the page is about to go away. */
export function flushToast() {
  if (current) expire();
}
