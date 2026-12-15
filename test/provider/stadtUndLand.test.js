/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, beforeAll } from 'vitest';
import * as similarityCache from '../../lib/services/similarity-check/similarityCache.js';
import { mockFredy, providerConfig } from '../utils.js';
import * as provider from '../../lib/provider/stadtUndLand.js';

/**
 * STADT UND LAND answers its search from a JSON api. Assertions are structural, so the file runs
 * against the recording (`yarn test:offline`) and against the live api (`yarn test`).
 */
const TEST_TIMEOUT = 120_000;
const job = { id: 'stadtUndLand', notificationAdapter: null, spatialFilter: null, specFilter: null };

async function run() {
  const Fredy = await mockFredy();
  const runConfig = provider.createConfig(providerConfig.stadtUndLand, []);
  const fredy = new Fredy(runConfig, job, provider.metaInformation.id, similarityCache, undefined);
  return fredy.execute();
}

describe('#stadtUndLand provider testsuite()', () => {
  /** @type {any[]} */
  let listings;

  beforeAll(async () => {
    listings = await run();
  }, TEST_TIMEOUT);

  it('finds flats with warm rent, size, rooms, address and a link to the advert', () => {
    expect(listings).toBeInstanceOf(Array);
    expect(listings.length).toBeGreaterThan(0);
    for (const listing of listings) {
      expect(listing.link).toMatch(/^https:\/\/www\.stadtundland\.de\/wohnungssuche\/\d+%2F\d+%2F\d+$/);
      expect(listing.price).toBeGreaterThan(0);
      expect(listing.chargesIncluded).toBe(true);
      expect(listing.size).toBeGreaterThan(0);
      expect(listing.rooms).toBeGreaterThan(0);
      expect(listing.address).toMatch(/\d{5} /);
    }
  });

  it.runIf(process.env.TEST_MODE === 'offline')('leaves out the swap offer of the recording', () => {
    expect(listings.some((listing) => /Tausch/i.test(listing.title))).toBe(false);
  });
});

describe('#stadtUndLand parsing', () => {
  const row = {
    headline: 'Suhler Straße 42, 1.G RE',
    address: {
      postal_code: '12629',
      city: 'Berlin',
      street: 'Suhler Straße',
      house_number: '42',
      precinct: 'Kienberg-Viertel',
    },
    details: { immoNumber: '1050/8119/00207', livingSpace: '56.29', rooms: '3.00', barrierFree: false },
    costs: {
      coldRent: '413,17',
      warmRent: '607,17',
      additionalCosts: '111',
      heatingCosts: '83',
      totalRent: '607,17',
      deposit: '1.239,51',
    },
    image: { filename: 'wohnungshelden/stadt_und_land_x.png' },
  };

  it('reads warm rent, charges, size, rooms, address, link and picture', () => {
    expect(provider.config.normalize(row)).toMatchObject({
      title: 'Suhler Straße 42, 1.G RE',
      link: 'https://www.stadtundland.de/wohnungssuche/1050%2F8119%2F00207',
      price: 607.17,
      chargesIncluded: true,
      charges: 194,
      size: 56.29,
      rooms: 3,
      address: 'Suhler Straße 42, 12629 Berlin',
      image: 'https://d2396ha8oiavw0.cloudfront.net/wohnungshelden/stadt_und_land_x.png',
    });
    expect(provider.config.normalize(row).description).toContain('Kaltmiete 413.17 €');
  });

  it('falls back to the Kaltmiete when no warm rent is given', () => {
    const listing = provider.config.normalize({ ...row, costs: { coldRent: '1.216,66' } });
    expect(listing.price).toBe(1216.66);
    expect(listing.chargesIncluded).toBe(false);
  });

  it('keeps the same id when only the rent changes', () => {
    const a = provider.config.normalize(row);
    const b = provider.config.normalize({ ...row, costs: { ...row.costs, totalRent: '650,00' } });
    expect(a.id).toBe(b.id);
  });

  it('reads both number spellings of the api', () => {
    expect(provider.toNumber('1.216,66')).toBe(1216.66);
    expect(provider.toNumber('72.68')).toBe(72.68);
    expect(provider.toNumber('2.00')).toBe(2);
    expect(provider.toNumber('')).toBeNull();
  });
});
