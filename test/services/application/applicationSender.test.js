/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import {
  isApplySupported,
  applyModeFor,
  applyActionForEmail,
} from '../../../lib/services/application/applicationSender.js';

describe('applicationSender', () => {
  describe('isApplySupported', () => {
    it('returns true for livingInBerlin', () => {
      expect(isApplySupported('livingInBerlin')).toBe(true);
    });
    it('returns true for adler', () => {
      expect(isApplySupported('adler')).toBe(true);
    });
    it('returns true for stadtUndLand', () => {
      expect(isApplySupported('stadtUndLand')).toBe(true);
    });
    it('returns false for immoscout', () => {
      expect(isApplySupported('immoscout')).toBe(false);
    });
  });

  describe('applyModeFor', () => {
    it('returns send for livingInBerlin', () => {
      expect(applyModeFor('livingInBerlin')).toBe('send');
    });
    it('returns prefill for adler', () => {
      expect(applyModeFor('adler')).toBe('prefill');
    });
    it('returns prefill for stadtUndLand', () => {
      expect(applyModeFor('stadtUndLand')).toBe('prefill');
    });
    it('returns null for unknown providers', () => {
      expect(applyModeFor('immoscout')).toBeNull();
    });
  });

  describe('applyActionForEmail', () => {
    it('marks a Living in Berlin listing as supported with send mode', () => {
      const listing = {
        id: '123',
        provider: 'livingInBerlin',
        link: 'https://www.livinginberlin.de/angebot/mieten/test/1',
      };
      const result = applyActionForEmail(listing, 'http://localhost:9998');
      expect(result.supported).toBe(true);
      expect(result.mode).toBe('send');
      // A link in an email is a GET without a session: it opens the listing in Fredy, which asks to
      // confirm, rather than the POST-only apply route.
      expect(result.applyUrl).toBe('http://localhost:9998/#/listings/listing/123?apply=1');
    });

    it('does not double the slash when the base url ends with one', () => {
      const listing = {
        id: '123',
        provider: 'livingInBerlin',
        link: 'https://www.livinginberlin.de/angebot/mieten/test/1',
      };
      expect(applyActionForEmail(listing, 'http://localhost:9998/').applyUrl).toBe(
        'http://localhost:9998/#/listings/listing/123?apply=1',
      );
    });

    it('has no apply url without a base url', () => {
      const listing = {
        id: '123',
        provider: 'livingInBerlin',
        link: 'https://www.livinginberlin.de/angebot/mieten/test/1',
      };
      expect(applyActionForEmail(listing, null).applyUrl).toBeNull();
    });

    it('marks a Stadt und Land listing as supported with prefill mode', () => {
      const listing = {
        id: '456',
        provider: 'stadtUndLand',
        link: 'https://www.stadtundland.de/wohnungssuche/1050%2F8119%2F00207',
      };
      const result = applyActionForEmail(listing, 'http://localhost:9998');
      expect(result.supported).toBe(true);
      expect(result.mode).toBe('prefill');
      expect(result.formUrl).toContain('wohnungshelden.de');
    });

    it('returns unsupported for immoscout', () => {
      const listing = { id: '789', provider: 'immoscout', link: 'https://www.immobilienscout24.de/expose/123' };
      const result = applyActionForEmail(listing, 'http://localhost:9998');
      expect(result.supported).toBe(false);
    });
  });
});
