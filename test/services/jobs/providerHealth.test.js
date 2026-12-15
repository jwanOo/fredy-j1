/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'path';
import { migratedDatabase, sqliteConnectionFor } from '../../mocks/migratedDatabase.js';

/*
 * Provider health (j1 fork) against the production schema: what a run stores, when the owner is
 * alerted, and that the alert is said once per outage.
 */

const root = path.resolve('.');

let db;
let storage;
let service;
let send;
let push;
let job;

beforeEach(async () => {
  db = await migratedDatabase();
  vi.resetModules();
  send = vi.fn(() => [Promise.resolve()]);
  push = vi.fn(async () => ({ sent: 1 }));
  job = { id: 'j1', userId: 'alice', notificationAdapter: [{ id: 'smtp' }] };
  vi.doMock(root + '/lib/services/storage/SqliteConnection.js', () => sqliteConnectionFor(() => db));
  vi.doMock(root + '/lib/services/storage/jobStorage.js', () => ({ getJob: () => job }));
  vi.doMock(root + '/lib/services/storage/settingsStorage.js', () => ({
    getSettings: async () => ({ baseUrl: 'http://localhost:9998' }),
  }));
  vi.doMock(root + '/lib/notification/notify.js', () => ({ send }));
  vi.doMock(root + '/lib/services/push/webPushService.js', () => ({ sendPushToUser: push }));
  storage = await import(root + '/lib/services/storage/providerHealthStorage.js');
  service = await import(root + '/lib/services/jobs/providerHealthService.js');
});

afterEach(() => db.close());

const run = (overrides = {}) =>
  service.trackProviderRun({
    jobId: 'j1',
    providerId: 'immoscout',
    providerName: 'ImmoScout',
    durationMs: 900,
    rawCount: 0,
    ...overrides,
  });

describe('recordProviderRun', () => {
  it('stores the run and counts empty runs in a row', () => {
    storage.recordProviderRun({ jobId: 'j1', providerId: 'p', durationMs: 10, rawCount: 0 });
    const row = storage.recordProviderRun({
      jobId: 'j1',
      providerId: 'p',
      durationMs: 20,
      rawCount: 0,
      error: 'HTTP 403',
    });
    expect(row).toMatchObject({
      consecutive_empty: 2,
      last_raw_count: 0,
      last_error: 'HTTP 403',
      last_duration_ms: 20,
    });
    expect(row.last_success_at).toBeNull();
  });

  it('resets the count and remembers the success once results come back', () => {
    storage.recordProviderRun({ jobId: 'j1', providerId: 'p', durationMs: 10, rawCount: 0, now: 1000 });
    const row = storage.recordProviderRun({
      jobId: 'j1',
      providerId: 'p',
      durationMs: 10,
      rawCount: 25,
      newCount: 2,
      now: 2000,
    });
    expect(row).toMatchObject({
      consecutive_empty: 0,
      last_raw_count: 25,
      last_new_count: 2,
      last_success_at: 2000,
      last_error: null,
    });
  });

  it('keeps one row per job and provider', () => {
    storage.recordProviderRun({ jobId: 'j1', providerId: 'a', durationMs: 1, rawCount: 1 });
    storage.recordProviderRun({ jobId: 'j1', providerId: 'a', durationMs: 1, rawCount: 1 });
    storage.recordProviderRun({ jobId: 'j1', providerId: 'b', durationMs: 1, rawCount: 1 });
    expect(storage.getProviderHealthForJobs(['j1']).map((r) => r.provider_id)).toEqual(['a', 'b']);
    expect(storage.getProviderHealthForJobs([])).toEqual([]);
  });
});

describe('trackProviderRun', () => {
  it('alerts the owner on the third empty run in a row, over the job channels and as a push', async () => {
    await run();
    await run();
    expect(send).not.toHaveBeenCalled();
    await run();

    expect(send).toHaveBeenCalledTimes(1);
    const [serviceName, [alert], channels, jobId] = send.mock.calls[0];
    expect(serviceName).toBe('ImmoScout');
    expect(alert.title).toContain('ImmoScout looks broken or blocked');
    expect(alert.link).toBe('http://localhost:9998/#/jobs');
    expect(channels).toEqual(job.notificationAdapter);
    expect(jobId).toBe('j1');
    expect(push).toHaveBeenCalledWith('alice', expect.objectContaining({ tag: 'provider-health-immoscout' }));
  });

  it('says it once per outage, and again only after the provider recovered and broke again', async () => {
    for (let i = 0; i < 6; i++) await run();
    expect(send).toHaveBeenCalledTimes(1);

    await run({ rawCount: 30 });
    for (let i = 0; i < 3; i++) await run();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('names the error when the runs failed rather than came back empty', async () => {
    for (let i = 0; i < 3; i++) await run({ error: 'HTTP 403 Forbidden' });
    expect(send.mock.calls[0][1][0].title).toContain('HTTP 403 Forbidden');
  });

  it('never alerts a provider that keeps returning results', async () => {
    for (let i = 0; i < 5; i++) await run({ rawCount: 12 });
    expect(send).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('never throws, even when every channel fails', async () => {
    send.mockImplementation(() => {
      throw new Error('smtp down');
    });
    push.mockRejectedValue(new Error('push down'));
    for (let i = 0; i < 3; i++) await expect(run()).resolves.toBeUndefined();
    // Marked as alerted despite the failure, so a broken channel does not alert on every run.
    expect(storage.getProviderHealth('j1', 'immoscout').alerted_at).not.toBeNull();
  });
});

describe('alertText', () => {
  it('mentions the last good result when there was one', () => {
    const { body } = service.alertText(
      { consecutive_empty: 3, last_error: null, last_success_at: Date.UTC(2026, 11, 15, 9, 30) },
      'Adler',
    );
    expect(body).toContain('2026-12-15 09:30 UTC');
    expect(body).toContain('no results at all');
  });
});
