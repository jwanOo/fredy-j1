/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import * as similarityCache from '../../lib/services/similarity-check/similarityCache.js';
import { mockFredy, providerConfig } from '../utils.js';
import * as mockStore from '../mocks/mockStore.js';
import * as provider from '../../lib/provider/adler.js';

/**
 * Adler Group's flat search is one server-rendered page. Assertions are structural, so the file
 * runs against the fixture (`yarn test:offline`) and against the live site (`yarn test`).
 */
const TEST_TIMEOUT = 120_000;
const job = { id: 'adler', notificationAdapter: null, spatialFilter: null, specFilter: null };

async function run() {
  const Fredy = await mockFredy();
  const runConfig = provider.createConfig(providerConfig.adler, []);
  const fredy = new Fredy(runConfig, job, provider.metaInformation.id, similarityCache, undefined);
  return fredy.execute();
}

describe('#adler provider testsuite()', () => {
  /** @type {any[]} */
  let listings;

  beforeAll(async () => {
    listings = await run();
  }, TEST_TIMEOUT);

  it('finds flats with warm rent, size, rooms, address and an exposé link', () => {
    expect(listings).toBeInstanceOf(Array);
    expect(listings.length).toBeGreaterThan(0);
    for (const listing of listings) {
      expect(new URL(listing.link).searchParams.get('tx_adlereverreal_show[listing]')).toMatch(/^\d+$/);
      expect(listing.price).toBeGreaterThan(0);
      expect(listing.chargesIncluded).toBe(true);
      expect(listing.size).toBeGreaterThan(0);
      expect(listing.address).toMatch(/\d{5} /);
    }
  });
});

describe('#adler with provider_details enabled', () => {
  afterEach(() => vi.restoreAllMocks());

  it.runIf(process.env.TEST_MODE === 'offline')(
    'adds the full headline, Kaltmiete and move-in date',
    async () => {
      vi.spyOn(mockStore, 'getUserSettings').mockReturnValue({ provider_details: [provider.metaInformation.id] });
      const listings = await run();
      expect(listings.length).toBeGreaterThan(0);
      for (const listing of listings) {
        expect(listing.title).toBe('3-Zimmer Wohnung mit Loggia in grüner Lage!');
        expect(listing.description).toContain('Kaltmiete 805 €');
        expect(listing.description).toContain('Verfügbar ab 01.08.2026');
        expect(listing.charges).toBe(240);
      }
    },
    TEST_TIMEOUT,
  );
});

describe('#adler parsing', () => {
  it('reads a card: headline without its ellipsis, street, postcode, size, rooms and warm rent', () => {
    const html = `<div class="single-object"><div class="object-headline">
        <a href="/expose?tx_adlereverreal_show%5Blisting%5D=823&amp;cHash=abc"><h3>3-Zimmer Wohnung mit Loggia ...</h3></a></div>
        <table><tr><td>Straße 43Nr.48</td><td><p>74,90
          qm</p></td></tr><tr><td>13125 Berlin</td><td><p>3</p></td></tr>
        <tr><td><p><a class="show-on-map">Auf Karte zeigen</a></p></td><td><b>1.045€</b></td></tr></table></div>`;
    const [row] = provider.parseSearchPage(html);
    expect(row.id).toBe('823');
    const listing = provider.config.normalize(row);
    expect(listing).toMatchObject({
      title: '3-Zimmer Wohnung mit Loggia',
      price: 1045,
      size: 74.9,
      rooms: 3,
      address: 'Straße 43Nr.48, 13125 Berlin',
    });
    expect(listing.link).toBe('https://www.adler-group.com/expose?tx_adlereverreal_show%5Blisting%5D=823&cHash=abc');
  });

  it('reads the exposé spec table, including a size written as "<129,54 qm"', () => {
    const { specs } = provider.parseExpose(
      '<table><tr><td class="expose-spec-key">Wohnfläche</td><td>&lt;129,54 qm</td></tr><tr><td class="expose-spec-key">Warmmiete</td><td>2.283 €</td></tr></table>',
    );
    expect(provider.firstNumber(specs['Wohnfläche'])).toBe(129.54);
    expect(provider.firstNumber(specs['Warmmiete'])).toBe(2283);
  });
});
