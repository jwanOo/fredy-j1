/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Stadt und Land uses a Wohnungshelden embedded form with custom fields and a data privacy
 * checkbox. The form is an Angular SPA that requires user interaction for consent, so we generate
 * a prefilled URL for the user to open and submit.
 *
 * The Wohnungshelden company id for Stadt und Land: a2cd1bb4-85f1-4cee-b259-1d7606552194
 */
const WOHNUNGSHELDEN_COMPANY_ID = 'a2cd1bb4-85f1-4cee-b259-1d7606552194';

/**
 * Build the Wohnungshelden application form URL for a Stadt und Land listing.
 *
 * @param {Object} listing The listing row.
 * @returns {string|null} The URL, or null if the listing has no usable id.
 */
export function buildStadtUndLandFormUrl(listing) {
  const immoNumber = extractImmoNumber(listing);
  if (!immoNumber) return null;
  const encoded = encodeURIComponent(immoNumber);
  return `https://app.wohnungshelden.de/public-ui/listings/${encoded}/application?c=${WOHNUNGSHELDEN_COMPANY_ID}`;
}

/**
 * Extract the immoNumber from the listing link or external id.
 *
 * Stadt und Land detail links are: stadtundland.de/wohnungssuche/<immoNumber>
 *
 * @param {Object} listing
 * @returns {string|null}
 */
function extractImmoNumber(listing) {
  if (listing.link) {
    const match = listing.link.match(/wohnungssuche\/([^/?#]+)/);
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

/**
 * Handle a Stadt und Land application. Always returns a prefill URL since the form requires
 * user consent and has custom fields.
 *
 * @param {Object} params
 * @param {Object} params.listing The listing row.
 * @param {Object} params.profile The applicant profile from settings.
 * @returns {Promise<{ok: boolean, error?: string, prefillUrl?: string, mode: string}>}
 */
export async function sendStadtUndLand({ listing }) {
  const formUrl = buildStadtUndLandFormUrl(listing);
  if (!formUrl) {
    return { ok: false, error: 'Could not determine Stadt und Land listing id' };
  }

  return {
    ok: true,
    prefillUrl: formUrl,
    mode: 'prefill',
  };
}
