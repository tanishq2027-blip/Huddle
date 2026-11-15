/** Stroke icons on a 24px grid, drawn by CSS (stroke: currentColor), for rows built in script. */
const svg = (paths: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

export const icons = {
  more: svg('<circle cx="5.5" cy="12" r="1.2" class="dot"/><circle cx="12" cy="12" r="1.2" class="dot"/><circle cx="18.5" cy="12" r="1.2" class="dot"/>'),
  close: svg('<path d="M7 7l10 10M17 7L7 17"/>'),
  grip: svg('<path d="M9 7h.01M15 7h.01M9 12h.01M15 12h.01M9 17h.01M15 17h.01"/>'),
  plus: svg('<path d="M12 6v12M6 12h12"/>'),
  play: svg('<path d="M8 6.2v11.6a.8.8 0 0 0 1.2.7l9.4-5.8a.8.8 0 0 0 0-1.4L9.2 5.5A.8.8 0 0 0 8 6.2z" class="fill"/>'),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
  queue: svg('<path d="M4 7h11M4 12h11M4 17h7M17 14v6M14 17h6"/>'),
};
