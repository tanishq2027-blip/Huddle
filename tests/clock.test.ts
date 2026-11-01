import assert from 'node:assert/strict';
import test from 'node:test';
import { bestOffset, makeSample, median } from '../shared/clock.ts';

test('makeSample recovers the offset on a symmetric trip', () => {
  const sample = makeSample(1000, 5010, 1020);
  assert.equal(sample.rtt, 20);
  assert.equal(sample.offset, 4000);
});

test('bestOffset ignores slow, lopsided round trips', () => {
  const offset = bestOffset([
    { offset: 4000, rtt: 4 },
    { offset: 4090, rtt: 180 },
    { offset: 3950, rtt: 120 },
    { offset: 4060, rtt: 90 },
  ]);
  assert.equal(offset, 4000);
});

test('bestOffset has no answer without samples', () => {
  assert.equal(bestOffset([]), null);
});

test('median handles odd and even lengths', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
});
