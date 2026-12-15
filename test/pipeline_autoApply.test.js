/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFredy } from './utils.js';
import { get as getLastNotification, reset as resetNotifications } from './mocks/mockNotification.js';

/*
 * Where automatic applications sit in a job run: after the filters, before the notification, and
 * never in the way of it. Which listings are applied to is autoApplyService's and tested there.
 */

const autoApply = vi.fn();
vi.mock('../lib/services/application/autoApplyService.js', () => ({ autoApplyNewListings: autoApply }));

const listing = (id) => ({
  id,
  title: `listing ${id}`,
  address: 'somewhere',
  price: '900',
  link: `http://example.com/${id}`,
});

async function run(providerId, listings) {
  const Fredy = await mockFredy();
  const fredy = new Fredy(
    {
      url: 'http://example.com',
      getListings: () => Promise.resolve(listings),
      normalize: (l) => l,
      filter: () => true,
      crawlFields: { id: 'id', title: 'title', address: 'address', price: 'price' },
      requiredFieldNames: ['id', 'title', 'address', 'price'],
    },
    { id: `job-${providerId}`, notificationAdapter: null, specFilter: null, spatialFilter: null },
    providerId,
    { checkAndAddEntry: () => false },
    undefined,
  );
  await fredy.execute();
  return getLastNotification()?.payload ?? [];
}

describe('automatic applications in a job run', () => {
  beforeEach(() => {
    resetNotifications();
    autoApply.mockReset();
  });

  it('get the listings that survived the filters, and mark the applied ones in the notification', async () => {
    autoApply.mockImplementation(async (listings) => new Map([[listings[0].id, { ok: true, profileName: 'Rakan' }]]));
    const notified = await run('autoApplyA', [listing('a1'), listing('a2')]);

    expect(autoApply).toHaveBeenCalledTimes(1);
    expect(autoApply.mock.calls[0][1]).toBe('autoApplyA');
    expect(notified).toHaveLength(2);
    const applied = notified.filter((l) => l.autoApplied);
    expect(applied).toHaveLength(1);
    expect(applied[0].autoAppliedAs).toBe('Rakan');
  });

  it('never cost the notification, even when they throw', async () => {
    autoApply.mockRejectedValue(new Error('boom'));
    const notified = await run('autoApplyB', [listing('b1')]);
    expect(notified).toHaveLength(1);
    expect(notified[0].autoApplied).toBeUndefined();
  });
});
