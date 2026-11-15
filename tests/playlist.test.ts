import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goNext, goPrevious, hasNext, HISTORY_LIMIT, removeTrack, select } from '../shared/playlist.ts';
import type { Playlist } from '../shared/playlist.ts';

const library = ['a', 'b', 'c', 'd'];
const make = (track: string | null, queue: string[] = [], history: string[] = []): Playlist => ({ track, queue, history });

test('next plays Up next before the library', () => {
  const playlist = make('a', ['d']);
  assert.equal(goNext(playlist, library), true);
  assert.deepEqual(playlist, make('d', [], ['a']));
});

test('next with an empty queue continues through the library', () => {
  const playlist = make('b');
  assert.equal(goNext(playlist, library), true);
  assert.equal(playlist.track, 'c');
  assert.deepEqual(playlist.history, ['b']);
});

test('next stops after the last library song', () => {
  const playlist = make('d');
  assert.equal(hasNext(playlist, library), false);
  assert.equal(goNext(playlist, library), false);
  assert.deepEqual(playlist, make('d'));
});

test('previous goes back and next returns to where you were', () => {
  const playlist = make('a');
  goNext(playlist, library);
  assert.equal(goPrevious(playlist, 1000), 'previous');
  assert.equal(playlist.track, 'a');
  assert.deepEqual(playlist.queue, ['b']);
  goNext(playlist, library);
  assert.equal(playlist.track, 'b');
});

test('previous restarts once a song has played a few seconds', () => {
  const playlist = make('b', [], ['a']);
  assert.equal(goPrevious(playlist, 5000), 'restart');
  assert.deepEqual(playlist, make('b', [], ['a']));
});

test('previous with no history restarts', () => {
  const playlist = make('a');
  assert.equal(goPrevious(playlist, 0), 'restart');
  assert.equal(playlist.track, 'a');
});

test('previous after a restart still steps back', () => {
  const playlist = make('b', [], ['a']);
  goPrevious(playlist, 9000);
  assert.equal(goPrevious(playlist, 500), 'previous');
  assert.equal(playlist.track, 'a');
});

test('picking a song remembers the one before it', () => {
  const playlist = make('a');
  assert.equal(select(playlist, 'c'), true);
  assert.equal(select(playlist, 'c'), false);
  assert.deepEqual(playlist.history, ['a']);
});

test('history is capped and skips repeats', () => {
  const playlist = make('x');
  for (let i = 0; i < HISTORY_LIMIT + 10; i++) select(playlist, i % 2 ? 'x' : `s${i}`);
  assert.equal(playlist.history.length, HISTORY_LIMIT);
  const again = make('a', [], ['a']);
  select(again, 'b');
  assert.deepEqual(again.history, ['a']);
});

test('removing a queued song drops it from the queue and history', () => {
  const playlist = make('a', ['c', 'b'], ['c']);
  assert.equal(removeTrack(playlist, 'c', library), 'none');
  assert.deepEqual(playlist, make('a', ['b'], []));
});

test('removing the playing song moves on to the next one', () => {
  const queued = make('b', ['d']);
  assert.equal(removeTrack(queued, 'b', library), 'switched');
  assert.equal(queued.track, 'd');
  const last = make('d');
  assert.equal(removeTrack(last, 'd', library), 'switched');
  assert.equal(last.track, 'a');
  const only = make('a');
  assert.equal(removeTrack(only, 'a', ['a']), 'cleared');
  assert.equal(only.track, null);
});
