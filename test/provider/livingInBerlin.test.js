/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import * as similarityCache from '../../lib/services/similarity-check/similarityCache.js';
import { mockFredy, providerConfig } from '../utils.js';
import * as mockStore from '../mocks/mockStore.js';
import * as provider from '../../lib/provider/livingInBerlin.js';

/**
 * Living in Berlin's rental overview is one server-rendered page. Assertions are structural, so
 * the file runs against the fixture (`yarn test:offline`) and against the live site (`yarn test`).
 */
const TEST_TIMEOUT = 120_000;
const job = { id: 'livingInBerlin', notificationAdapter: null, spatialFilter: null, specFilter: null };

async function run() {
  const Fredy = await mockFredy();
  const runConfig = provider.createConfig(providerConfig.livingInBerlin, []);
  const fredy = new Fredy(runConfig, job, provider.metaInformation.id, similarityCache, undefined);
  return fredy.execute();
}

describe('#livingInBerlin provider testsuite()', () => {
  /** @type {any[]} */
  let listings;

  beforeAll(async () => {
    listings = await run();
  }, TEST_TIMEOUT);

  it('finds flats with price, size, rooms and a detail link', () => {
    expect(listings).toBeInstanceOf(Array);
    expect(listings.length).toBeGreaterThan(0);
    for (const listing of listings) {
      expect(listing.link).toMatch(/^https:\/\/www\.livinginberlin\.de\/angebot\/mieten\/.+\/\d+$/);
      expect(listing.title).not.toBe('');
      expect(listing.price).toBeGreaterThan(0);
    }
  });

  it('leaves out offices, shops, halls and parking spaces', () => {
    for (const listing of listings) {
      expect(listing.title).not.toMatch(/büro|gewerbe|stellpl|lagerhalle|ladenlokal/i);
    }
  });

  it.runIf(process.env.TEST_MODE === 'offline')('drops the swap apartment the overview carries', () => {
    expect(listings.some((listing) => /tausch/i.test(listing.title))).toBe(false);
  });
});

describe('#livingInBerlin with provider_details enabled', () => {
  afterEach(() => vi.restoreAllMocks());

  it.runIf(process.env.TEST_MODE === 'offline')(
    'takes the Gesamtmiete as price and adds the street',
    async () => {
      vi.spyOn(mockStore, 'getUserSettings').mockReturnValue({ provider_details: [provider.metaInformation.id] });
      const listings = await run();
      // Every detail page is served the same recording, so the similarity check keeps just one flat.
      const [flat] = listings;
      expect(flat).toBeDefined();
      expect(flat.price).toBe(890.5);
      expect(flat.chargesIncluded).toBe(true);
      expect(flat.charges).toBe(240.5);
      expect(flat.address).toMatch(/^Musterstraße 1, .+, Berlin$/);
      expect(flat.description).toContain('Bezugsfrei: 2027-02-01');
    },
    TEST_TIMEOUT,
  );
});

describe('#livingInBerlin parsing', () => {
  const card = (title, figures, id = '1') => `<div class="uk-card"><div class="uk-card-body">
      <h3 class="uk-card-title">Berlin - Steglitz</h3><p>${title}</p>${figures}</div>
      <div class="uk-card-footer"><a href="angebot/mieten/slug/${id}">Zum Objekt</a></div></div>`;

  it('reads the figures that follow each label, even a size the site mislabels with €', () => {
    const [row] = provider.parseOverview(
      card(
        'Großzügige 5-Zimmer-Wohnung',
        '<span class="uk-text-muted">Zimmer:</span> 5<br><span class="uk-text-muted">Wohnfläche:</span> 121,42 €<br><span class="uk-text-muted">Kaltmiete:</span> 1.499,00 €',
      ),
    );
    const listing = provider.config.normalize(row);
    expect(listing).toMatchObject({ rooms: 5, size: 121.42, price: 1499, address: 'Steglitz, Berlin' });
    expect(listing.link).toBe('https://www.livinginberlin.de/angebot/mieten/slug/1');
  });

  it('keeps an empty figure empty', () => {
    const [row] = provider.parseOverview(
      card(
        'Büro',
        '<span class="uk-text-muted">Wohnfläche:</span><br><span class="uk-text-muted">Kaltmiete:</span> 2.499,00 €',
      ),
    );
    expect(provider.config.normalize(row).size).toBeNull();
  });

  it('reads the detail facts and German dates', () => {
    const facts = provider.parseDetailFacts(
      '<dl><dt>Gesamtmiete</dt><dd>1.649,00 €</dd><dt>Bezugsfrei</dt><dd>15.01.2027</dd></dl>',
    );
    expect(provider.firstNumber(facts['Gesamtmiete'])).toBe(1649);
    expect(provider.germanDateToIso(facts['Bezugsfrei'])).toBe('2027-01-15');
    expect(provider.germanDateToIso('sofort')).toBeNull();
  });
});
