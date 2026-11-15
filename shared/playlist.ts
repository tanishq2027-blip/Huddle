/**
 * What plays next, what played before, and what happens when a song is removed.
 * Pure rules on a small piece of state, shared by the laptop server and mirrored by the
 * phone's Kotlin server, so both behave identically.
 *
 * - Up next (the queue) always wins. With an empty queue, playback continues through the
 *   library in order and stops after the last song.
 * - Every song playback leaves is remembered in a short history.
 * - Previous restarts the song if it has played for a few seconds (as music apps do);
 *   otherwise it steps back through history, putting the current song at the front of
 *   Up next so Next returns to it.
 */
export type Playlist = { track: string | null; queue: string[]; history: string[] };

export const HISTORY_LIMIT = 50;
/** Past this point, Previous restarts the current song instead of going back. */
export const RESTART_AFTER_MS = 3000;

function remember(playlist: Playlist, track: string | null) {
  if (!track || playlist.history.at(-1) === track) return;
  playlist.history.push(track);
  if (playlist.history.length > HISTORY_LIMIT) playlist.history.splice(0, playlist.history.length - HISTORY_LIMIT);
}

/** The song after the current one in library order, or null after the last song. */
function followingInLibrary(track: string | null, library: string[]): string | null {
  if (!library.length) return null;
  if (!track) return library[0];
  const index = library.indexOf(track);
  return index >= 0 ? (library[index + 1] ?? null) : null;
}

/** Moves to the next song. Returns false at the end of the library (nothing changes). */
export function goNext(playlist: Playlist, library: string[]): boolean {
  const next = playlist.queue.length ? playlist.queue.shift()! : followingInLibrary(playlist.track, library);
  if (!next) return false;
  remember(playlist, playlist.track);
  playlist.track = next;
  return true;
}

export function hasNext(playlist: Playlist, library: string[]): boolean {
  return playlist.queue.length > 0 || followingInLibrary(playlist.track, library) !== null;
}

/** Returns 'restart' when the current song should start over, 'previous' when it changed. */
export function goPrevious(playlist: Playlist, positionMs: number): 'restart' | 'previous' {
  if (positionMs > RESTART_AFTER_MS || !playlist.history.length) return 'restart';
  const previous = playlist.history.pop()!;
  if (playlist.track) playlist.queue.unshift(playlist.track);
  playlist.track = previous;
  return 'previous';
}

/** Plays a song picked from the library. Returns false if it was already playing. */
export function select(playlist: Playlist, track: string): boolean {
  if (track === playlist.track) return false;
  remember(playlist, playlist.track);
  playlist.track = track;
  return true;
}

/**
 * Removes a song from the library. `library` is the order before removal. Returns
 * 'switched' if the removed song was playing and another took its place, 'cleared' if
 * nothing is left to play, or 'none' if the current song is unaffected.
 */
export function removeTrack(playlist: Playlist, track: string, library: string[]): 'switched' | 'cleared' | 'none' {
  playlist.queue = playlist.queue.filter((queued) => queued !== track);
  playlist.history = playlist.history.filter((played) => played !== track);
  if (playlist.track !== track) return 'none';
  const rest = library.filter((song) => song !== track);
  const next = playlist.queue.shift() ?? followingInLibrary(track, library) ?? rest[0] ?? null;
  playlist.track = next === track ? null : next;
  return playlist.track ? 'switched' : 'cleared';
}
