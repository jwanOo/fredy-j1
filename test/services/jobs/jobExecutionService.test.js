/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';

describe('services/jobs/jobExecutionService', () => {
  /** @type {EventEmitter} */
  let bus;
  let calls;
  let state;

  async function initService(settings = { demoMode: false }) {
    const root = (await import('node:path')).resolve('.');
    const svcPath = root + '/lib/services/jobs/jobExecutionService.js';
    const busPath = root + '/lib/services/events/event-bus.js';
    const jobStoragePath = root + '/lib/services/storage/jobStorage.js';
    const userStoragePath = root + '/lib/services/storage/userStorage.js';
    const settingsStoragePath = root + '/lib/services/storage/settingsStorage.js';
    const brokerPath = root + '/lib/services/sse/sse-broker.js';
    const utilsPath = root + '/lib/utils.js';
    const loggerPath = root + '/lib/services/logger.js';
    const notifyPath = root + '/lib/notification/notify.js';
    const pipelinePath = root + '/lib/FredyPipelineExecutioner.js';
    const puppeteerPath = root + '/lib/services/extractor/puppeteerExtractor.js';

    vi.resetModules();
    vi.doMock(busPath, () => ({ bus }));
    vi.doMock(jobStoragePath, () => ({
      getJob: (id) => state.jobsById[id] || null,
      getJobs: () => state.jobsList.slice(),
      updateJobLastRunAt: (id, timestamp) => calls.lastRunUpdates.push({ id, timestamp }),
    }));
    vi.doMock(userStoragePath, () => ({
      getUsers: () => state.users.slice(),
      getUser: (id) => state.users.find((u) => u.id === id) || null,
    }));
    // The service reads settings live rather than from a snapshot handed in at startup, so demo
    // mode and working hours follow the settings UI without a restart. The mock therefore has to
    // serve what the scenario configured.
    vi.doMock(settingsStoragePath, () => ({
      getSettings: async () => settings,
    }));
    vi.doMock(brokerPath, () => ({
      sendToUsers: (...args) => calls.sent.push(args),
    }));
    vi.doMock(utilsPath, () => ({
      duringWorkingHoursOrNotSet: () => false,
      getPackageVersion: async () => '0.0.0-test',
    }));
    vi.doMock(loggerPath, () => {
      const m = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
      return { default: m };
    });
    vi.doMock(notifyPath, () => ({ send: async () => [] }));
    vi.doMock(puppeteerPath, () => ({
      launchBrowser: async (...args) => {
        calls.launchBrowser.push(args);
        if (state.launchError) throw state.launchError;
        return state.browser;
      },
      closeBrowser: async (browser) => {
        calls.closeBrowser.push(browser);
      },
    }));
    vi.doMock(pipelinePath, () => ({
      default: class {
        constructor(config, job, providerId, similarityCache, browser, options) {
          calls.pipeline.push({ config, job, providerId, similarityCache, browser, options });
          this.runReport = { rawCount: state.rawCounts?.[providerId] ?? 5, newCount: 0, error: null };
          this._providerId = providerId;
        }

        async execute() {
          calls.executed.push(this._providerId);
          if (state.delays?.[this._providerId]) await new Promise((r) => setTimeout(r, state.delays[this._providerId]));
          calls.finished.push(this._providerId);
        }
      },
    }));
    vi.doMock(root + '/lib/services/demo/demoService.js', () => ({
      DEMO_JOB_ID: 'demo-job',
      isDemoJob: (jobId) => jobId === 'demo-job',
    }));
    vi.doMock(root + '/lib/services/tour/tourService.js', () => ({
      isTourJob: (jobId) => typeof jobId === 'string' && jobId.startsWith('tour-'),
    }));
    vi.doMock(root + '/lib/services/jobs/run-state.js', () => ({
      isRunning: () => false,
      markRunning: (id) => {
        calls.markRunning.push(id);
        return true;
      },
      markFinished: (id) => calls.markFinished.push(id),
    }));
    // j1 fork: every provider run is reported to provider health; recorded here instead of stored.
    vi.doMock(root + '/lib/services/jobs/providerHealthService.js', () => ({
      trackProviderRun: async (run) => calls.health.push(run),
    }));

    const mod = await import(svcPath);
    mod.initJobExecutionService({ providers: state.providers, intervalMs: 0 });
    return mod;
  }

  beforeEach(() => {
    bus = new EventEmitter();
    calls = {
      sent: [],
      markRunning: [],
      markFinished: [],
      lastRunUpdates: [],
      launchBrowser: [],
      closeBrowser: [],
      pipeline: [],
      health: [],
      executed: [],
      finished: [],
    };
    state = {
      jobsById: {},
      jobsList: [],
      users: [],
      providers: [],
      browser: { connected: true },
    };
  });

  it('forwards SSE jobStatus to owner, shared users and admins', async () => {
    state.jobsById['j1'] = { id: 'j1', userId: 'owner1', shared_with_user: ['u2'] };
    state.users = [
      { id: 'a1', isAdmin: true },
      { id: 'owner1', isAdmin: false },
      { id: 'u2', isAdmin: false },
    ];

    await initService();

    bus.emit('jobs:status', { jobId: 'j1', running: true });

    expect(calls.sent.length, 'sendToUsers should be called once').toBe(1);
    const [recipients, event, data] = calls.sent[0];
    expect(event).toBe('jobStatus');
    expect(data).toEqual({ jobId: 'j1', running: true });
    const got = new Set(recipients);
    const expected = new Set(['owner1', 'u2', 'a1']);
    expect(got).toEqual(expected);
  });

  it('runs all jobs for admin; only own jobs for regular user', async () => {
    state.jobsList = [
      { id: 'j1', enabled: true, userId: 'u1', provider: [] },
      { id: 'j2', enabled: true, userId: 'u2', provider: [] },
    ];
    state.users = [
      { id: 'u1', isAdmin: false },
      { id: 'u2', isAdmin: false },
      { id: 'admin', isAdmin: true },
    ];

    await initService();

    // Non-admin: only own jobs
    bus.emit('jobs:runAll', { userId: 'u1' });
    // allow microtasks to flush
    await new Promise((r) => setTimeout(r, 0));
    expect(new Set(calls.markRunning)).toEqual(new Set(['j1']));

    // Admin: all jobs
    calls.markRunning = [];
    bus.emit('jobs:runAll', { userId: 'admin' });
    await new Promise((r) => setTimeout(r, 0));
    expect(new Set(calls.markRunning)).toEqual(new Set(['j1', 'j2']));
  });

  it('persists last_run_at when a job is executed', async () => {
    state.jobsById['j1'] = { id: 'j1', enabled: true, userId: 'u1', provider: [] };
    state.jobsList = [state.jobsById['j1']];
    state.users = [{ id: 'u1', isAdmin: false }];

    await initService();

    const before = Date.now();
    bus.emit('jobs:runOne', { jobId: 'j1' });
    await new Promise((r) => setTimeout(r, 0));
    const after = Date.now();

    expect(calls.lastRunUpdates.length).toBe(1);
    const [update] = calls.lastRunUpdates;
    expect(update.id).toBe('j1');
    expect(update.timestamp).toBeGreaterThanOrEqual(before);
    expect(update.timestamp).toBeLessThanOrEqual(after);
  });

  it('launches and reuses a single shared browser across all providers in a job', async () => {
    // Providers hand out a fresh config per run instead of mutating a shared one, so the double
    // mirrors that: createConfig() returns a new object every time it is called.
    const provider = (id, config) => ({
      metaInformation: { id },
      createConfig: vi.fn((sourceConfig, blacklist) => ({ ...config, blacklist })),
    });
    state.providers = [
      provider('api-provider', { url: 'https://api.example/', getListings: vi.fn() }),
      provider('browser-provider', {
        url: 'https://browser.example/',
        getListings: vi.fn(),
      }),
      provider('browser-provider-2', {
        url: 'https://browser-2.example/',
        getListings: vi.fn(),
      }),
    ];
    state.jobsById.j1 = {
      id: 'j1',
      enabled: true,
      userId: 'u1',
      provider: state.providers.map(({ metaInformation }) => ({ id: metaInformation.id })),
    };

    await initService();
    bus.emit('jobs:runOne', { jobId: 'j1' });
    await vi.waitFor(() => expect(calls.markFinished).toEqual(['j1']));

    expect(calls.launchBrowser).toEqual([['https://api.example/', {}]]);
    expect(calls.pipeline.map(({ browser }) => browser)).toEqual([state.browser, state.browser, state.browser]);
    expect(calls.closeBrowser).toEqual([state.browser]);
  });

  it('starts no browser for providers that declare they need none, and one for the first that does', async () => {
    // An ImmoScout-only job cold started Chromium every five minutes, and a Chromium that would not
    // start failed every provider of the job, the API ones included.
    const provider = (id, config) => ({
      metaInformation: { id },
      createConfig: vi.fn(() => ({ ...config })),
    });
    state.providers = [
      provider('api-provider', { url: 'https://api.example/', getListings: vi.fn(), needsBrowser: false }),
      provider('browser-provider', { url: 'https://browser.example/', getListings: vi.fn() }),
    ];
    state.jobsById.j1 = {
      id: 'j1',
      enabled: true,
      userId: 'u1',
      provider: state.providers.map(({ metaInformation }) => ({ id: metaInformation.id })),
    };

    await initService();
    bus.emit('jobs:runOne', { jobId: 'j1' });
    await vi.waitFor(() => expect(calls.markFinished).toEqual(['j1']));

    expect(calls.launchBrowser).toEqual([['https://browser.example/', {}]]);
    expect(calls.pipeline.map(({ browser }) => browser)).toEqual([undefined, state.browser]);
  });

  it('starts no browser at all for a job of API-only providers', async () => {
    state.providers = [
      {
        metaInformation: { id: 'api-provider' },
        createConfig: vi.fn(() => ({ url: 'https://api.example/', getListings: vi.fn(), needsBrowser: false })),
      },
    ];
    state.jobsById.j1 = { id: 'j1', enabled: true, userId: 'u1', provider: [{ id: 'api-provider' }] };

    await initService();
    bus.emit('jobs:runOne', { jobId: 'j1' });
    await vi.waitFor(() => expect(calls.markFinished).toEqual(['j1']));

    expect(calls.launchBrowser).toEqual([]);
    expect(calls.closeBrowser).toEqual([]);
  });

  it('forwards live proxyUrl and browserCdpUrl settings into launchBrowser', async () => {
    state.providers = [
      {
        metaInformation: { id: 'browser-provider' },
        createConfig: vi.fn(() => ({ url: 'https://browser.example/', getListings: vi.fn() })),
      },
    ];
    state.jobsById.j1 = { id: 'j1', enabled: true, userId: 'u1', provider: [{ id: 'browser-provider' }] };

    await initService({
      demoMode: false,
      proxyUrl: ' http://proxy.example:8080 ',
      browserCdpUrl: ' http://browser.example:9222 ',
    });
    bus.emit('jobs:runOne', { jobId: 'j1' });
    await vi.waitFor(() => expect(calls.markFinished).toEqual(['j1']));

    expect(calls.launchBrowser).toEqual([
      [
        'https://browser.example/',
        { proxyUrl: 'http://proxy.example:8080', browserCdpUrl: 'http://browser.example:9222' },
      ],
    ]);
  });

  describe('j1 fork: parallel browser-free providers, health and catch-up', () => {
    const apiProvider = (id) => ({
      metaInformation: { id, name: id.toUpperCase() },
      createConfig: vi.fn(() => ({ url: `https://${id}.example/`, getListings: vi.fn(), needsBrowser: false })),
    });
    const browserProvider = (id) => ({
      metaInformation: { id, name: id.toUpperCase() },
      createConfig: vi.fn(() => ({ url: `https://${id}.example/`, getListings: vi.fn() })),
    });
    const runJob = async (job, settings) => {
      state.jobsById[job.id] = job;
      await initService(settings);
      bus.emit('jobs:runOne', { jobId: job.id });
      await vi.waitFor(() => expect(calls.markFinished).toEqual([job.id]));
    };

    it('runs browser-free providers at the same time, before the browser ones', async () => {
      state.providers = [browserProvider('slowpage'), apiProvider('a'), apiProvider('b'), apiProvider('c')];
      state.delays = { a: 30, b: 30, c: 30 };
      await runJob({
        id: 'j1',
        enabled: true,
        userId: 'u1',
        provider: state.providers.map(({ metaInformation }) => ({ id: metaInformation.id })),
      });

      // All three API providers started before the first of them finished: they ran in parallel.
      expect(calls.executed.slice(0, 3).sort()).toEqual(['a', 'b', 'c']);
      expect(calls.finished.indexOf('a')).toBeGreaterThanOrEqual(0);
      expect(calls.executed.indexOf('slowpage')).toBe(3);
      expect(calls.executed.indexOf('slowpage')).toBeGreaterThan(calls.finished.indexOf('a'));
    });

    it('never runs more than PARALLEL_BROWSER_FREE_PROVIDERS at once', async () => {
      state.providers = ['a', 'b', 'c', 'd', 'e'].map(apiProvider);
      state.delays = { a: 30, b: 30, c: 30, d: 30, e: 30 };
      await runJob({
        id: 'j1',
        enabled: true,
        userId: 'u1',
        provider: state.providers.map((p) => ({ id: p.metaInformation.id })),
      });
      // The fourth only starts once one of the first three is done.
      expect(calls.executed.indexOf('d')).toBeGreaterThanOrEqual(3);
      expect(calls.finished.length).toBe(5);
    });

    it('reports every provider run to provider health with its raw count', async () => {
      state.providers = [apiProvider('a'), browserProvider('b')];
      state.rawCounts = { a: 0, b: 12 };
      await runJob({ id: 'j1', enabled: true, userId: 'u1', provider: [{ id: 'a' }, { id: 'b' }] });

      const byProvider = Object.fromEntries(calls.health.map((run) => [run.providerId, run]));
      expect(byProvider.a).toMatchObject({ jobId: 'j1', providerName: 'A', rawCount: 0, error: null });
      expect(byProvider.b).toMatchObject({ jobId: 'j1', providerName: 'B', rawCount: 12 });
      expect(byProvider.b.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('reports a browser that will not start as a failed run of that provider', async () => {
      state.providers = [browserProvider('b')];
      state.launchError = new Error('Chromium would not start');
      await runJob({ id: 'j1', enabled: true, userId: 'u1', provider: [{ id: 'b' }] });

      expect(calls.pipeline).toEqual([]);
      expect(calls.health).toEqual([
        expect.objectContaining({ providerId: 'b', rawCount: 0, error: 'Chromium would not start' }),
      ]);
    });

    it('reads two pages to catch up after a long gap, one page otherwise', async () => {
      state.providers = [apiProvider('a')];
      const longAgo = Date.now() - 4 * 15 * 60_000;
      await runJob(
        { id: 'j1', enabled: true, userId: 'u1', provider: [{ id: 'a' }], lastRunAt: longAgo },
        {
          demoMode: false,
          interval: 15,
        },
      );
      expect(calls.pipeline[0].options).toEqual({ catchUpPages: 2 });
    });

    it('does not catch up after a normal interval', async () => {
      state.providers = [apiProvider('a')];
      await runJob(
        { id: 'j1', enabled: true, userId: 'u1', provider: [{ id: 'a' }], lastRunAt: Date.now() - 15 * 60_000 },
        { demoMode: false, interval: 15 },
      );
      expect(calls.pipeline[0].options).toEqual({ catchUpPages: 1 });
    });
  });

  describe('onboarding tour', () => {
    const tourJob = {
      id: 'tour-u1',
      enabled: true,
      userId: 'u1',
      provider: [],
      blacklist: [],
      notificationAdapter: [],
    };

    it('never runs the example job on a run-all, even when somebody switched it on', async () => {
      const realJob = { ...tourJob, id: 'j1' };
      state.jobsList = [tourJob, realJob];
      state.jobsById = Object.fromEntries(state.jobsList.map((job) => [job.id, job]));
      state.users = [{ id: 'admin', isAdmin: true }];

      await initService();
      bus.emit('jobs:runAll', { userId: 'admin' });
      await vi.waitFor(() => expect(calls.markFinished).toEqual(['j1']));

      expect(calls.markRunning).toEqual(['j1']);
    });

    it('refuses a manual run of the example job, which ignores the enabled flag otherwise', async () => {
      state.jobsList = [tourJob];
      state.jobsById = { [tourJob.id]: tourJob };

      await initService();
      bus.emit('jobs:runOne', { jobId: tourJob.id });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(calls.markRunning).toEqual([]);
      expect(calls.lastRunUpdates).toEqual([]);
    });
  });

  describe('demo mode', () => {
    const demoJob = (id) => ({ id, enabled: true, userId: 'u1', provider: [], blacklist: [], notificationAdapter: [] });

    it('runs only the demo job on a run-all', async () => {
      state.jobsList = [demoJob('demo-job'), demoJob('other-job')];
      state.jobsById = Object.fromEntries(state.jobsList.map((job) => [job.id, job]));

      await initService({ demoMode: true });
      bus.emit('jobs:runAll', { userId: null });
      await vi.waitFor(() => expect(calls.markFinished).toEqual(['demo-job']));

      expect(calls.lastRunUpdates.map((entry) => entry.id)).toEqual(['demo-job']);
    });

    it('refuses to run a job that is not the demo job', async () => {
      state.jobsList = [demoJob('other-job')];
      state.jobsById = Object.fromEntries(state.jobsList.map((job) => [job.id, job]));

      await initService({ demoMode: true });
      bus.emit('jobs:runOne', { jobId: 'other-job' });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(calls.markRunning).toEqual([]);
      expect(calls.lastRunUpdates).toEqual([]);
    });

    it('still runs the demo job when triggered manually', async () => {
      state.jobsList = [demoJob('demo-job')];
      state.jobsById = Object.fromEntries(state.jobsList.map((job) => [job.id, job]));

      await initService({ demoMode: true });
      bus.emit('jobs:runOne', { jobId: 'demo-job' });
      await vi.waitFor(() => expect(calls.markFinished).toEqual(['demo-job']));
    });
  });
});
