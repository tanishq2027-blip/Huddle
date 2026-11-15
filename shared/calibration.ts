export const CHIRP_COUNT = 6;
export const CHIRP_PERIOD_MS = 1000;
/** The guest chirps halfway between the host's chirps. */
export const GUEST_CHIRP_DELAY_MS = 500;
const CHIRP_SECONDS = 0.05;
/** How far above the recording's typical level a sweep must rise to count. */
const MIN_PEAK_RATIO = 30;
const MIN_RELATIVE_PEAK = 0.25;
const MIN_PAIRS = 3;
const MIN_STEADY_RUNS = 2;
const MAX_STEADY_SPREAD_MS = 15;
/** Below this, a phone is already in sync and needs no correction. */
export const IN_SYNC_MS = 8;
/** A real guest beats the faint trace the host's sweep leaves in the guest search. */
const MIN_GUEST_TO_HOST = 0.1;
const PEAK_SPACING_MS = 300;
/** The loud host sweep leaks into the guest search, so this stretch is skipped. */
const HOST_GUARD_MS = 80;

export const HOST_CHIRP = { from: 1500, to: 3500 };
export const GUEST_CHIRP = { from: 3500, to: 1500 };
const ZAP_SECONDS = 0.07;
const ZAP_HIGH = 5200;
const ZAP_LOW = 900;

export type CalibrationProfile = 'quick' | 'deep';

/**
 * Quick Sync is two short checks with zaps 0.6 s apart, which leaves room for room echo and
 * still measures phones up to about 220 ms out of sync. Deep Sync keeps the slow, three-check routine.
 */
export const PROFILES: Record<
  CalibrationProfile,
  { periodMs: number; guestDelayMs: number; count: number; runs: number; guardMs: number }
> = {
  quick: { periodMs: 600, guestDelayMs: 300, count: 5, runs: 2, guardMs: HOST_GUARD_MS },
  deep: { periodMs: CHIRP_PERIOD_MS, guestDelayMs: GUEST_CHIRP_DELAY_MS, count: CHIRP_COUNT, runs: 3, guardMs: HOST_GUARD_MS },
};

type Sweep = { from: number; to: number };

/** A short frequency sweep, which stands out sharply from room noise and from the other sweep. */
export function makeChirp(sampleRate: number, sweep: Sweep): Float32Array {
  const { from, to } = sweep;
  const length = Math.round(sampleRate * CHIRP_SECONDS);
  const chirp = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const phase = 2 * Math.PI * (from * time + ((to - from) * time * time) / (2 * CHIRP_SECONDS));
    chirp[i] = Math.sin(phase) * Math.sin((Math.PI * i) / length) ** 2;
  }
  return chirp;
}

/**
 * A blaster "pew": an exponential pitch dive with a bright harmonic and a short noise crack.
 * The host dives and the guest rises, so the two never look alike to the search.
 */
export function makeZap(sampleRate: number, from: number, to: number): Float32Array {
  const length = Math.round(sampleRate * ZAP_SECONDS);
  const zap = new Float32Array(length);
  let phase = 0;
  let seed = 7;
  for (let i = 0; i < length; i++) {
    const progress = i / length;
    phase += (2 * Math.PI * from * (to / from) ** progress) / sampleRate;
    const envelope = Math.min(1, i / (sampleRate * 0.002)) * (1 - progress) ** 1.5;
    seed = (seed * 16807) % 2147483647;
    const crack = (seed / 2147483647 - 0.5) * Math.max(0, 1 - i / (sampleRate * 0.006)) * 0.5;
    zap[i] = (Math.sin(phase) * 0.75 + Math.sin(2 * phase) * 0.25) * envelope + crack;
  }
  return zap;
}

export function calibrationSounds(profile: CalibrationProfile, sampleRate: number) {
  return profile === 'quick'
    ? { host: makeZap(sampleRate, ZAP_HIGH, ZAP_LOW), guest: makeZap(sampleRate, ZAP_LOW, ZAP_HIGH) }
    : { host: makeChirp(sampleRate, HOST_CHIRP), guest: makeChirp(sampleRate, GUEST_CHIRP) };
}

function correlate(recording: Float32Array, template: Float32Array): Float32Array {
  const scores = new Float32Array(Math.max(0, recording.length - template.length));
  for (let i = 0; i < scores.length; i++) {
    let correlation = 0;
    for (let j = 0; j < template.length; j++) correlation += recording[i + j] * template[j];
    scores[i] = Math.abs(correlation);
  }
  return scores;
}

function medianOf(values: Float32Array | number[]): number {
  const sorted = Array.from(values).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** Finds each sweep separately, so a dropped chunk of audio only affects nearby beats. */
function findPeaks(scores: Float32Array, spacing: number, count: number) {
  const typical = medianOf(scores) || Number.EPSILON;
  const remaining = scores.slice();
  const peaks: number[] = [];
  let strongest = 0;
  for (let found = 0; found < count; found++) {
    let peak = 0;
    for (let i = 1; i < remaining.length; i++) if (remaining[i] > remaining[peak]) peak = i;
    const score = remaining[peak];
    strongest = Math.max(strongest, score);
    if (score < typical * MIN_PEAK_RATIO || score < strongest * MIN_RELATIVE_PEAK) break;
    peaks.push(peak);
    remaining.fill(0, Math.max(0, peak - spacing), peak + spacing);
  }
  return { peaks, strongest, ratio: strongest / typical };
}

/** Halves the rate so the search stays quick; the sweeps sit well below the new limit. */
function halveRate(recording: Float32Array): Float32Array {
  const halved = new Float32Array(Math.floor(recording.length / 2));
  for (let i = 0; i < halved.length; i++) halved[i] = (recording[i * 2] + recording[i * 2 + 1]) / 2;
  return halved;
}

export type Measurement = {
  /** How late (ms) the guest sounded relative to the host, or null if either wasn't heard. */
  errorMs: number | null;
  hostConfidence: number;
  guestConfidence: number;
  peakLevel: number;
};

export function measureGuestError(
  recording: Float32Array,
  sampleRate: number,
  profile: CalibrationProfile = 'deep',
): number | null {
  return analyzeRecording(recording, sampleRate, profile).errorMs;
}

export function analyzeRecording(
  recording: Float32Array,
  sampleRate: number,
  profile: CalibrationProfile = 'deep',
): Measurement {
  const { periodMs, guestDelayMs, count } = PROFILES[profile];
  const rate = sampleRate / 2;
  const samples = halveRate(recording);
  const toSamples = (ms: number) => Math.round((rate * ms) / 1000);
  const sounds = calibrationSounds(profile, rate);
  const spacing = toSamples(Math.min(PEAK_SPACING_MS, periodMs * 0.75));

  const hostScores = correlate(samples, sounds.host);
  const host = findPeaks(hostScores, spacing, count);
  const guestScores = correlate(samples, sounds.guest);
  const guard = toSamples(PROFILES[profile].guardMs);
  for (const peak of host.peaks) guestScores.fill(0, Math.max(0, peak - guard), peak + guard);
  const guest = findPeaks(guestScores, spacing, count);

  const period = toSamples(periodMs);
  const errors = host.peaks.flatMap((hostPeak) => {
    const partner = guest.peaks.find((peak) => peak > hostPeak && peak < hostPeak + period);
    return partner === undefined ? [] : [((partner - hostPeak) / rate) * 1000 - guestDelayMs];
  });

  const heard = errors.length >= MIN_PAIRS && guest.strongest >= host.strongest * MIN_GUEST_TO_HOST;
  return {
    errorMs: heard ? medianOf(errors) : null,
    hostConfidence: host.ratio,
    guestConfidence: guest.ratio,
    peakLevel: recording.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0),
  };
}

export type RunSummary = {
  errorMs: number | null;
  /** Largest disagreement (ms) between the runs that were heard. */
  spreadMs: number;
  runsHeard: number;
  steady: boolean;
  /** Every check that heard the phone found it already lined up. */
  inSync: boolean;
};

export function summarizeRuns(runs: Measurement[]): RunSummary {
  const errors = runs.flatMap((run) => (run.errorMs === null ? [] : [run.errorMs]));
  if (errors.length === 0) return { errorMs: null, spreadMs: 0, runsHeard: 0, steady: false, inSync: false };
  const spreadMs = Math.max(...errors) - Math.min(...errors);
  // One clean check saying "already lined up" is enough; a missed check shouldn't fail the phone.
  const inSync = errors.every((error) => Math.abs(error) <= IN_SYNC_MS);
  return {
    errorMs: medianOf(errors),
    spreadMs,
    runsHeard: errors.length,
    steady: inSync || (errors.length >= MIN_STEADY_RUNS && spreadMs <= MAX_STEADY_SPREAD_MS),
    inSync,
  };
}
