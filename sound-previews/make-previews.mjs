import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 48000;
const out = import.meta.dirname;
mkdirSync(out, { recursive: true });

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((value, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A blaster "pew": an exponential pitch dive with a bright harmonic and a noise crack at the start. */
function laserZap(from, to, seconds = 0.07) {
  const length = Math.round(RATE * seconds);
  const sound = new Float32Array(length);
  let phase = 0;
  let seed = 7;
  for (let i = 0; i < length; i++) {
    const t = i / length;
    const frequency = from * (to / from) ** t;
    phase += (2 * Math.PI * frequency) / RATE;
    const envelope = Math.min(1, i / (RATE * 0.002)) * (1 - t) ** 1.5;
    seed = (seed * 16807) % 2147483647;
    const crack = (seed / 2147483647 - 0.5) * Math.max(0, 1 - i / (RATE * 0.006)) * 0.5;
    sound[i] = (Math.sin(phase) * 0.75 + Math.sin(2 * phase) * 0.25) * envelope + crack;
  }
  return sound;
}

/** An 8-bit "bip": the pitch climbs in hard steps, then the signal is crushed to a few bits. */
function glitchBlip(from, to, seconds = 0.07, steps = 8) {
  const length = Math.round(RATE * seconds);
  const sound = new Float32Array(length);
  const holdEvery = Math.round(RATE / 12000);
  const levels = 2 ** 5;
  let phase = 0;
  let held = 0;
  for (let i = 0; i < length; i++) {
    const t = i / length;
    const step = Math.floor(t * steps) / (steps - 1);
    const frequency = from * (to / from) ** Math.min(1, step);
    phase += (2 * Math.PI * frequency) / RATE;
    const envelope = Math.min(1, i / (RATE * 0.002)) * (1 - t * 0.6);
    const square = Math.tanh(Math.sin(phase) * 4) * 0.8;
    if (i % holdEvery === 0) held = Math.round(square * envelope * levels) / levels;
    sound[i] = held;
  }
  return sound;
}

/** Host and guest sounds in the Quick Sync rhythm: a host hit, then the guest's mirror image. */
function rhythm(host, guest, beats = 4, periodSeconds = 0.25) {
  const period = Math.round(RATE * periodSeconds);
  const track = new Float32Array(period * 2 * beats + RATE / 2);
  for (let beat = 0; beat < beats; beat++) {
    track.set(host, beat * 2 * period);
    track.set(guest, (beat * 2 + 1) * period);
  }
  return track;
}

const zapHost = laserZap(5200, 900);
const zapGuest = laserZap(900, 5200);
const blipHost = glitchBlip(1200, 4800);
const blipGuest = glitchBlip(4800, 1200);

writeFileSync(join(out, '1 Laser Zap - single.wav'), wav(zapHost));
writeFileSync(join(out, '1 Laser Zap - calibration rhythm.wav'), wav(rhythm(zapHost, zapGuest)));
writeFileSync(join(out, '2 Glitch Blip - single.wav'), wav(blipHost));
writeFileSync(join(out, '2 Glitch Blip - calibration rhythm.wav'), wav(rhythm(blipHost, blipGuest)));
