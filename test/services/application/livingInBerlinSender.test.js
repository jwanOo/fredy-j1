/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  sendLivingInBerlin,
  readForm,
  readSubmissionResult,
} from '../../../lib/services/application/senders/livingInBerlin.js';

/*
 * Both fixtures are recorded from livinginberlin.de (Dec 2026):
 * - livingInBerlin_apply_form.html: a detail page with its contact form.
 * - livingInBerlin_apply_rejected.html: the answer to an empty POST with `abschicken`, which the
 *   site rejects with a `.uk-alert-danger` box. Without `abschicken`, the site answers with the
 *   unchanged page (also HTTP 200), which is what the old sender took for a success.
 */
const fixture = (name) => fs.readFileSync(path.resolve('test/testFixtures', name), 'utf8');
const FORM_PAGE = fixture('livingInBerlin_apply_form.html');
const REJECTED_PAGE = fixture('livingInBerlin_apply_rejected.html');
const LINK =
  'https://www.livinginberlin.de/angebot/mieten/hochwertig-moeblierte-2-zimmer-wohnung-in-prenzlauer-berg/2700';
const PROFILE = { firstName: 'Rakan', lastName: 'Test', phone: '0170 1234567', email: 'rakan@example.org' };

const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body });
const SUCCESS_PAGE = FORM_PAGE.replace(
  '<h3>Kontaktanfrage</h3>',
  '<h3>Kontaktanfrage</h3><div class="uk-alert-success" data-uk-alert><p>Vielen Dank für Ihre Anfrage.</p></div>',
);

describe('livingInBerlin sender', () => {
  describe('readForm', () => {
    it("reads the absolute action without the fragment, and the site's own object id", () => {
      expect(readForm(FORM_PAGE, LINK)).toEqual({ action: LINK, objektId: 'Anfrage Objekt ID WE914' });
    });

    it('returns null when the page has no form', () => {
      expect(readForm('<html><body>Angebot nicht mehr verfügbar</body></html>', LINK)).toBeNull();
    });
  });

  describe('readSubmissionResult', () => {
    it("reads the site's rejection, with its own message", () => {
      const result = readSubmissionResult(REJECTED_PAGE);
      expect(result.outcome).toBe('rejected');
      expect(result.message).toContain('Pflichtfelder bitte ausfüllen.');
    });

    it('does not take the unchanged page for a success', () => {
      expect(readSubmissionResult(FORM_PAGE).outcome).toBe('unconfirmed');
    });

    it('recognises a confirmation', () => {
      expect(readSubmissionResult(SUCCESS_PAGE).outcome).toBe('sent');
    });
  });

  describe('sendLivingInBerlin', () => {
    it("loads the form, then posts it with abschicken and the site's object id", async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(response(FORM_PAGE))
        .mockResolvedValueOnce(response(SUCCESS_PAGE));
      const result = await sendLivingInBerlin({
        listing: { link: LINK },
        profile: PROFILE,
        letterText: 'Hallo',
        fetchImpl,
      });

      expect(result).toEqual({ ok: true });
      const [postUrl, init] = fetchImpl.mock.calls[1];
      expect(postUrl).toBe(LINK);
      expect(init.method).toBe('POST');
      const body = new URLSearchParams(init.body);
      expect(body.has('abschicken')).toBe(true);
      expect(body.get('website')).toBe('');
      expect(body.get('inputObjektid')).toBe('Anfrage Objekt ID WE914');
      expect(body.get('inputVorname')).toBe('Rakan');
      expect(body.get('inputTel')).toBe('0170 1234567');
      expect(body.get('inputNachricht')).toBe('Hallo');
    });

    it("reports the site's rejection instead of a success", async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(response(FORM_PAGE))
        .mockResolvedValueOnce(response(REJECTED_PAGE));
      const result = await sendLivingInBerlin({
        listing: { link: LINK },
        profile: PROFILE,
        letterText: 'x',
        fetchImpl,
      });
      expect(result.ok).toBe(false);
      expect(result.error).toContain('Pflichtfelder bitte ausfüllen.');
    });

    it('reports an HTTP 200 without a confirmation as unconfirmed, not as sent', async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(response(FORM_PAGE)).mockResolvedValueOnce(response(FORM_PAGE));
      const result = await sendLivingInBerlin({
        listing: { link: LINK },
        profile: PROFILE,
        letterText: 'x',
        fetchImpl,
      });
      expect(result).toMatchObject({ ok: false, unconfirmed: true });
    });

    it('does not post when the listing page has no form any more', async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(response('<html><body>weg</body></html>'));
      const result = await sendLivingInBerlin({
        listing: { link: LINK },
        profile: PROFILE,
        letterText: 'x',
        fetchImpl,
      });
      expect(result.ok).toBe(false);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('does not post without the phone number the site requires', async () => {
      const fetchImpl = vi.fn();
      const result = await sendLivingInBerlin({
        listing: { link: LINK },
        profile: { ...PROFILE, phone: '' },
        letterText: 'x',
        fetchImpl,
      });
      expect(result.ok).toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses a link that is not Living in Berlin', async () => {
      const fetchImpl = vi.fn();
      const result = await sendLivingInBerlin({
        listing: { link: 'https://example.org/1' },
        profile: PROFILE,
        fetchImpl,
      });
      expect(result.ok).toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });
});
