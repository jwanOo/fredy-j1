/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import * as cheerio from 'cheerio';

/**
 * Sends an application to a Living in Berlin listing.
 *
 * The detail page at livinginberlin.de/angebot/mieten/<slug>/<id> has a plain HTML form
 * (`form#lib-cta`) that POSTs back to the same page. Fields: inputObjektid (prefilled by the site
 * with the agency's own object id, e.g. "Anfrage Objekt ID WE914" - not the number in the URL),
 * inputVorname, inputName, inputTel, inputEmail, inputNachricht, an optional inputWhatsapp checkbox,
 * a honeypot `website` that must stay empty, and the submit button `abschicken`.
 *
 * The site only handles the form when `abschicken` is part of the body. Without it the POST just
 * renders the page again with HTTP 200, which is why a 200 alone proves nothing. A rejected
 * submission comes back as the same page with a `.uk-alert-danger` box above the form.
 *
 * So the sender
 * 1. loads the page and reads the form (gone form = listing gone),
 * 2. posts it with the site's own object id and `abschicken`,
 * 3. only reports success when the answer confirms it, and reports the site's own error text when
 *    it refuses. An answer that is neither is reported as unconfirmed, not as sent.
 *
 * No captcha.
 */

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'de-DE,de;q=0.9',
};
const REQUEST_TIMEOUT_MS = 30_000;
const FORM_SELECTOR = 'form#lib-cta';

/** Wording of the site's confirmation. Checked only when no error box is present. */
const SUCCESS_TEXT = /vielen dank|erfolgreich|wurde (?:versendet|gesendet|übermittelt)|wir melden uns/i;

/**
 * What the answer to the POST says.
 *
 * Exported for the tests.
 *
 * @param {string} html
 * @returns {{outcome: 'sent'|'rejected'|'unconfirmed', message?: string}}
 */
export function readSubmissionResult(html) {
  const $ = cheerio.load(html ?? '');
  const danger = $('.uk-alert-danger');
  if (danger.length > 0) {
    const message = danger
      .find('p')
      .map((_, p) => $(p).text().trim())
      .get()
      .filter(Boolean)
      .join(' ');
    return { outcome: 'rejected', message: message || danger.text().trim() || 'Rejected by the site' };
  }
  const success = $('.uk-alert-success');
  if (success.length > 0) return { outcome: 'sent', message: success.text().trim() };
  const formArea = $('#formular').text();
  if (SUCCESS_TEXT.test(formArea)) return { outcome: 'sent' };
  // The page re-rendered with its form and no error box: that is what an ignored POST looks like,
  // so it is not taken as a success.
  return { outcome: 'unconfirmed' };
}

/**
 * Read the form of a detail page.
 *
 * Exported for the tests.
 *
 * @param {string} html
 * @param {string} pageUrl Used to resolve the form's relative action (the page sets a `<base>`).
 * @returns {{action: string, objektId: string}|null} Null when the page has no contact form.
 */
export function readForm(html, pageUrl) {
  const $ = cheerio.load(html ?? '');
  const form = $(FORM_SELECTOR);
  if (form.length === 0) return null;
  const base = $('base').attr('href') || pageUrl;
  const rawAction = form.attr('action') || pageUrl;
  // The fragment (#formular) only scrolls the browser; it is never sent to the server.
  const action = new URL(rawAction, base).href.replace(/#.*$/, '');
  const objektId = form.find('[name="inputObjektid"]').attr('value') ?? '';
  return { action, objektId };
}

/**
 * @param {Object} params
 * @param {Object} params.listing The listing row.
 * @param {Object} params.profile The applicant profile from settings.
 * @param {string} params.letterText The rendered application letter.
 * @param {typeof fetch} [params.fetchImpl] Injectable for the tests.
 * @returns {Promise<{ok: boolean, error?: string, unconfirmed?: boolean}>}
 */
export async function sendLivingInBerlin({ listing, profile, letterText, fetchImpl = fetch }) {
  const url = listing?.link;
  if (!url || !url.includes('livinginberlin.de')) {
    return { ok: false, error: 'Not a Living in Berlin listing' };
  }
  if (!profile?.phone) {
    // Required by the site; posting without it would only come back as a rejection.
    return { ok: false, error: 'Applicant profile has no phone number, which Living in Berlin requires' };
  }

  const page = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!page.ok) return { ok: false, error: `Could not load the listing page (HTTP ${page.status})` };
  const form = readForm(await page.text(), url);
  if (!form) return { ok: false, error: 'The listing page has no contact form any more (listing probably gone)' };

  const body = new URLSearchParams();
  body.append('website', '');
  body.append('inputObjektid', form.objektId);
  body.append('inputVorname', profile.firstName ?? '');
  body.append('inputName', profile.lastName ?? '');
  body.append('inputTel', profile.phone ?? '');
  body.append('inputEmail', profile.email ?? '');
  body.append('inputNachricht', letterText ?? '');
  body.append('abschicken', '');

  const response = await fetchImpl(form.action, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded', Referer: url },
    body: body.toString(),
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };

  const result = readSubmissionResult(await response.text());
  if (result.outcome === 'sent') return { ok: true };
  if (result.outcome === 'rejected')
    return { ok: false, error: `Living in Berlin refused the form: ${result.message}` };
  return {
    ok: false,
    unconfirmed: true,
    error:
      'Living in Berlin did not confirm the application. It may or may not have arrived - check your inbox for a confirmation before trying again.',
  };
}
