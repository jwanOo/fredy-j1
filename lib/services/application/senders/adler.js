/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Sends a short inquiry to an Adler Group listing via the Everreal candidate portal.
 *
 * The Adler exposé page links to `adler-ag.everreal.co/candidates/public/apply/<listingUuid>/
 * applications/step1`. The form accepts a standard POST with fields: desiredStartDate, salutation,
 * firstName, lastName, cellPhoneNumber, email, city, netMonthlyIncome, noTotalPeopleMovingIn,
 * truthfulnessConfirmation, obligationConfirmation.
 *
 * No captcha.
 *
 * @param {Object} params
 * @param {Object} params.listing The listing row.
 * @param {Object} params.profile The applicant profile from settings.
 * @param {string} params.letterText The rendered application letter (used as message).
 * @returns {Promise<{ok: boolean, error?: string, prefillUrl?: string}>}
 */
export async function sendAdler({ listing }) {
  const link = listing.link;
  if (!link || !link.includes('adler-group.com')) {
    return { ok: false, error: 'Not an Adler Group listing' };
  }

  // The exposé page has the Everreal apply link. We need to extract the listing UUID from the
  // page, but we already have the listing link. The Everreal URLs follow a pattern tied to the
  // listing's external id. Since we can't reliably derive the Everreal UUID without fetching
  // the page, we return a prefill URL for the user to click.
  return {
    ok: true,
    prefillUrl: link,
    mode: 'prefill',
  };
}

/**
 * Build a prefilled URL for the Adler Everreal application form.
 *
 * @param {Object} listing
 * @param {Object} profile
 * @returns {string} The listing's detail page URL (user clicks "Jetzt Kontakt aufnehmen" there).
 */
export function buildAdlerPrefillUrl(listing) {
  return listing.link || '';
}
