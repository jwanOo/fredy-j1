/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../lib/services/jobs/providerHealthService.js', () => ({ trackProviderRun: async () => {} }));

const { jitteredDelay, catchUpPagesFor, runLimited, SCHEDULE_JITTER_SHARE } =
  await import('../../../lib/services/jobs/jobExecutionService.js');

/* The scheduling helpers of the j1 fork, without a scheduler around them. */

const MIN = 60_000;

describe('jitteredDelay', () => {
  it('moves a 15 minute interval by at most ±3 minutes', () => {
    expect(jitteredDelay(15 * MIN, () => 0)).toBe(12 * MIN);
    expect(jitteredDelay(15 * MIN, () => 0.5)).toBe(15 * MIN);
    expect(jitteredDelay(15 * MIN, () => 0.999999)).toBeLessThanOrEqual(18 * MIN);
    expect(SCHEDULE_JITTER_SHARE).toBe(0.2);
  });

  it('never schedules sooner than a minute', () => {
    expect(jitteredDelay(30_000, () => 0)).toBe(MIN);
  });
});

describe('catchUpPagesFor', () => {
  const now = Date.UTC(2026, 11, 15, 12, 0);

  it('reads two pages when the last run is more than three intervals ago', () => {
    expect(catchUpPagesFor(now - 46 * MIN, 15, now)).toBe(2);
    expect(catchUpPagesFor(now - 8 * 60 * MIN, 15, now)).toBe(2);
  });

  it('reads one page after a normal gap, a first run, or without an interval', () => {
    expect(catchUpPagesFor(now - 16 * MIN, 15, now)).toBe(1);
    expect(catchUpPagesFor(now - 45 * MIN, 15, now)).toBe(1);
    expect(catchUpPagesFor(null, 15, now)).toBe(1);
    expect(catchUpPagesFor(now - 99 * MIN, undefined, now)).toBe(1);
  });
});

describe('runLimited', () => {
  it('runs every item, never more than the limit at once, and survives a failing one', async () => {
    let running = 0;
    let peak = 0;
    const done = [];
    await runLimited([1, 2, 3, 4, 5, 6], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (n === 3) throw new Error('boom');
      done.push(n);
    });
    expect(peak).toBe(2);
    expect(done.sort()).toEqual([1, 2, 4, 5, 6]);
  });

  it('does nothing for no items', async () => {
    const task = vi.fn();
    await runLimited([], 3, task);
    expect(task).not.toHaveBeenCalled();
  });
});
