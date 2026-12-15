/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import path from 'path';

/*
 * Which new listings automatic applications pick, and when they stop. The application itself
 * (profile resolution, logging, status) is applyToListing's and has its own tests.
 */

const root = path.resolve('.');

let service;
let settings;
let rows;
let sentToday;
let apply;

const listing = (id) => ({ id });

beforeEach(async () => {
  vi.resetModules();
  settings = { auto_apply: { enabled: true, dailyLimit: 10 }, active_profile: 'J-1' };
  rows = {};
  sentToday = 0;
  apply = vi.fn(async () => ({ ok: true, status: 'sent', profileName: 'J-1' }));
  vi.doMock(root + '/lib/services/storage/settingsStorage.js', () => ({ getUserSettings: () => settings }));
  vi.doMock(root + '/lib/services/storage/listingsStorage.js', () => ({
    getListingById: (id) => rows[id] ?? { id, provider: 'livingInBerlin', is_active: 1 },
  }));
  vi.doMock(root + '/lib/services/storage/applicationLogStorage.js', () => ({
    countSentApplicationsSince: () => sentToday,
  }));
  vi.doMock(root + '/lib/services/application/applicationSender.js', () => ({
    applyModeFor: (provider) =>
      ({ livingInBerlin: 'send', adler: 'prefill', stadtUndLand: 'prefill' })[provider] ?? null,
    applyToListing: apply,
  }));
  service = await import(root + '/lib/services/application/autoApplyService.js');
});

describe('autoApplyNewListings', () => {
  it('applies to every new listing of a send-mode provider', async () => {
    const results = await service.autoApplyNewListings([listing('a'), listing('b')], 'livingInBerlin', 'alice');
    expect(apply).toHaveBeenCalledTimes(2);
    expect(results.get('a')).toEqual({ ok: true, profileName: 'J-1', error: undefined });
  });

  it('does nothing while it is switched off, which is the default', async () => {
    settings = {};
    await service.autoApplyNewListings([listing('a')], 'livingInBerlin', 'alice');
    expect(apply).not.toHaveBeenCalled();
  });

  it('does nothing for a portal whose form needs a click (prefill mode)', async () => {
    await service.autoApplyNewListings([listing('a')], 'adler', 'alice');
    await service.autoApplyNewListings([listing('a')], 'immoscout', 'alice');
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops at the daily limit, counting what was already sent in the last 24 hours', async () => {
    settings.auto_apply.dailyLimit = 3;
    sentToday = 2;
    await service.autoApplyNewListings([listing('a'), listing('b'), listing('c')], 'livingInBerlin', 'alice');
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('does not count a failed application against the limit', async () => {
    settings.auto_apply.dailyLimit = 1;
    apply.mockResolvedValueOnce({ ok: false, error: 'Living in Berlin refused the form: x' });
    await service.autoApplyNewListings([listing('a'), listing('b')], 'livingInBerlin', 'alice');
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('skips listings with scam signals, unless the user marked them safe', async () => {
    rows.a = { id: 'a', is_active: 1, scam_signals: ['far below market'] };
    rows.b = { id: 'b', is_active: 1, scam_signals: ['far below market'], scam_override: 'safe' };
    rows.c = { id: 'c', is_active: 1, scam_override: 'scam' };
    await service.autoApplyNewListings([listing('a'), listing('b'), listing('c')], 'livingInBerlin', 'alice');
    expect(apply.mock.calls.map(([row]) => row.id)).toEqual(['b']);
  });

  it('skips listings that are gone or inactive', async () => {
    rows.b = { id: 'b', is_active: 0 };
    await service.autoApplyNewListings([listing('b')], 'livingInBerlin', 'alice');
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops trying once the profile itself is the problem', async () => {
    apply.mockResolvedValue({ ok: false, error: "The active applicant profile 'Ahmad' no longer exists." });
    await service.autoApplyNewListings([listing('a'), listing('b'), listing('c')], 'livingInBerlin', 'alice');
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('never throws, so the notification always goes out', async () => {
    apply.mockRejectedValue(new Error('boom'));
    await expect(service.autoApplyNewListings([listing('a')], 'livingInBerlin', 'alice')).resolves.toBeInstanceOf(Map);
  });

  it('does nothing without a job owner', async () => {
    await service.autoApplyNewListings([listing('a')], 'livingInBerlin', null);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('autoApplyConfig', () => {
  it('is off by default and caps the limit', () => {
    expect(service.autoApplyConfig({})).toEqual({ enabled: false, dailyLimit: 10 });
    expect(service.autoApplyConfig({ auto_apply: { enabled: true, dailyLimit: 999 } })).toEqual({
      enabled: true,
      dailyLimit: 50,
    });
  });
});
