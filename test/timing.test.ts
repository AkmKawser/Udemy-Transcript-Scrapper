import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, elapsed, timeLeft } from '../src/utils/timing.ts';

test('formatDuration shows minutes, and hours when needed', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(65_400), '1:05');
  assert.equal(formatDuration(3_725_000), '1:02:05');
});

test('elapsed adds the current run to earlier ones and stops while paused', () => {
  assert.equal(elapsed({ elapsedMs: 5000, runStartedAt: 1000 }, 4000), 8000);
  assert.equal(elapsed({ elapsedMs: 5000 }, 99_000), 5000);
  assert.equal(elapsed({}, 99_000), 0);
});

test('timeLeft projects from the work done, once there is enough of it', () => {
  assert.equal(timeLeft(60_000, 2, 10), 240_000);
  assert.equal(timeLeft(60_000, 0.2, 10), undefined);
  assert.equal(timeLeft(60_000, 10, 10), 0);
});
