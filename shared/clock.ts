export type ClockSample = { offset: number; rtt: number };

/** Turns one ping/pong into an estimate of serverTime - clientTime. */
export function makeSample(sentAt: number, serverTime: number, receivedAt: number): ClockSample {
  const rtt = receivedAt - sentAt;
  return { offset: serverTime + rtt / 2 - receivedAt, rtt };
}

/** Averages the fastest quarter of samples, since slow round trips are the least symmetric. */
export function bestOffset(samples: ClockSample[]): number | null {
  if (samples.length === 0) return null;
  const fastest = [...samples]
    .sort((a, b) => a.rtt - b.rtt)
    .slice(0, Math.max(1, Math.ceil(samples.length / 4)));
  return fastest.reduce((sum, sample) => sum + sample.offset, 0) / fastest.length;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
