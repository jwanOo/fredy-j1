/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import { isSwapListing, mentionsSwap } from '../../lib/utils/swapListing.js';

describe('utils/swapListing', () => {
  it.each([
    'Wohnungstausch: 3 Zimmer in Pankow gegen 2 Zimmer in Mitte',
    'Tauschwohnung in Friedrichshain',
    'Tausch: schöne 2-Zimmer-Wohnung',
    '[Tausch] Altbau in Neukölln',
    '2-Zimmer-Wohnung, nur im Tausch',
    'Biete Tausch gegen größere Wohnung',
    'Wohnung zum Tausch angeboten',
    'Tausch gegen 3 Zimmer',
    'Ringtausch möglich',
    'Looking to swap my flat in Kreuzberg',
    'Apartment swap: 2 rooms Mitte',
  ])('recognises "%s"', (text) => {
    expect(mentionsSwap(text)).toBe(true);
  });

  it.each([
    '3-Zimmer-Wohnung mit Balkon in Pankow',
    'Fenster wurden 2024 ausgetauscht',
    'Austausch der Heizung erfolgt',
    'Tauschangebot: Kein Tausch',
    'Kein Tausch',
    'Erstbezug nach Sanierung',
    '',
  ])('leaves "%s" alone', (text) => {
    expect(mentionsSwap(text)).toBe(false);
  });

  it("reads Kleinanzeigen's swap attribute", () => {
    expect(isSwapListing({ title: '2 Zimmer', description: '', swapOffer: 'Nur Tausch' })).toBe(true);
    expect(isSwapListing({ title: '2 Zimmer', description: '', swapOffer: 'Kein Tausch' })).toBe(false);
  });

  it('reads the description as well as the headline', () => {
    expect(isSwapListing({ title: 'Schöne 3 Zimmer', description: 'Die Wohnung gibt es nur im Tausch.' })).toBe(true);
    expect(isSwapListing(null)).toBe(false);
  });
});
