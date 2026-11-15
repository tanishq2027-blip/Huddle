import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHIRP_COUNT,
  GUEST_CHIRP,
  GUEST_CHIRP_DELAY_MS,
  HOST_CHIRP,
  makeChirp,
  measureGuestError,
  PROFILES,
  calibrationSounds,
  summarizeRuns,
} from '../shared/calibration.ts';

const RATE = 48000;

function mix(target: Float32Array, chirp: Float32Array, atMs: number, gain: number) {
  const start = Math.round((atMs / 1000) * RATE);
  chirp.forEach((value, i) => {
    target[start + i] += value * gain;
  });
}

function record(guestLateMs: number, guestGain: number): Float32Array {
  const recording = new Float32Array(RATE * 8);
  let seed = 1;
  for (let i = 0; i < recording.length; i++) {
    seed = (seed * 16807) % 2147483647;
    recording[i] = (seed / 2147483647 - 0.5) * 0.02;
  }
  const micDelayMs = 137;
  for (let beat = 0; beat < CHIRP_COUNT; beat++) {
    mix(recording, makeChirp(RATE, HOST_CHIRP), 500 + micDelayMs + beat * 1000, 0.5);
    mix(recording, makeChirp(RATE, GUEST_CHIRP), 500 + micDelayMs + beat * 1000 + GUEST_CHIRP_DELAY_MS + guestLateMs, guestGain);
  }
  return recording;
}

test('measures a late guest', () => {
  const error = measureGuestError(record(105, 0.2), RATE);
  assert.ok(error !== null && Math.abs(error - 105) < 1, `got ${error}`);
});

test('measures an early, quiet guest', () => {
  const error = measureGuestError(record(-42, 0.05), RATE);
  assert.ok(error !== null && Math.abs(error + 42) < 1, `got ${error}`);
});

test('survives dropped chunks of audio', () => {
  const recording = record(-30, 0.2);
  const cut = (seconds: number, length: number) => {
    const at = seconds * RATE;
    recording.copyWithin(at, at + length);
  };
  cut(3.9, 256);
  cut(5.9, 512);
  const error = measureGuestError(recording, RATE);
  assert.ok(error !== null && Math.abs(error + 30) < 1, `got ${error}`);
});

test('does not mistake the host sweep for a silent guest', () => {
  const recording = new Float32Array(RATE * 8);
  for (let beat = 0; beat < CHIRP_COUNT; beat++) {
    mix(recording, makeChirp(RATE, HOST_CHIRP), 500 + beat * 1000, 0.5);
    mix(recording, makeChirp(RATE, GUEST_CHIRP), 590 + beat * 1000, 0.02);
  }
  assert.equal(measureGuestError(recording, RATE), null);
});

const run = (errorMs: number | null) => ({ errorMs, hostConfidence: 1, guestConfidence: 1, peakLevel: 1 });

test('agreeing runs give the middle value', () => {
  const summary = summarizeRuns([run(-108), run(-112), run(-110)]);
  assert.equal(summary.errorMs, -110);
  assert.equal(summary.steady, true);
});

test('a phone already in sync passes even if one check missed it', () => {
  const summary = summarizeRuns([run(3), run(null)]);
  assert.equal(summary.steady, true);
  assert.equal(summary.inSync, true);
});

test('one check alone is not enough to move a phone', () => {
  assert.equal(summarizeRuns([run(-60), run(null)]).steady, false);
});

test('disagreeing runs are not trusted', () => {
  assert.equal(summarizeRuns([run(-84), run(45), run(-110)]).steady, false);
});

test('Quick Sync measures laser zaps 0.6 s apart', () => {
  const { periodMs, guestDelayMs, count } = PROFILES.quick;
  const sounds = calibrationSounds('quick', RATE);
  const recording = new Float32Array(RATE * 5);
  for (let beat = 0; beat < count; beat++) {
    mix(recording, sounds.host, 400 + beat * periodMs, 0.5);
    mix(recording, sounds.guest, 400 + beat * periodMs + guestDelayMs + 200, 0.15);
  }
  const error = measureGuestError(recording, RATE, 'quick');
  assert.ok(error !== null && Math.abs(error - 200) < 1, `got ${error}`);
});

test('Quick Sync reports nothing when the guest is silent', () => {
  const sounds = calibrationSounds('quick', RATE);
  const recording = new Float32Array(RATE * 5);
  for (let beat = 0; beat < PROFILES.quick.count; beat++) mix(recording, sounds.host, 400 + beat * PROFILES.quick.periodMs, 0.5);
  assert.equal(measureGuestError(recording, RATE, 'quick'), null);
});

test('reports nothing when the guest is silent', () => {
  assert.equal(measureGuestError(record(0, 0), RATE), null);
});
