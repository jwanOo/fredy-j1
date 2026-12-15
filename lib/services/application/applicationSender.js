/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import logger from '../logger.js';
import { getUserSettings } from '../storage/settingsStorage.js';
import { logApplication, getLatestApplication } from '../storage/applicationLogStorage.js';
import { setListingStatus } from '../storage/listingsStorage.js';
import { ensureWatch } from '../storage/watchListStorage.js';
import { buildApplicationLetter, resolveActiveProfileEntry } from './applicationService.js';
import { sendLivingInBerlin } from './senders/livingInBerlin.js';
import { sendAdler } from './senders/adler.js';
import { sendStadtUndLand, buildStadtUndLandFormUrl } from './senders/stadtUndLand.js';

/**
 * Which providers support one-tap apply, and how.
 *
 * 'send' means the application is submitted server-side.
 * 'prefill' means a prefilled URL is opened for the user to submit.
 */
const SUPPORTED_PROVIDERS = {
  livingInBerlin: { mode: 'send', sender: sendLivingInBerlin },
  adler: { mode: 'prefill', sender: sendAdler },
  stadtUndLand: { mode: 'prefill', sender: sendStadtUndLand },
};

/**
 * @param {string} providerId
 * @returns {boolean}
 */
export function isApplySupported(providerId) {
  return providerId in SUPPORTED_PROVIDERS;
}

/**
 * @param {string} providerId
 * @returns {'send'|'prefill'|null}
 */
export function applyModeFor(providerId) {
  return SUPPORTED_PROVIDERS[providerId]?.mode ?? null;
}

/**
 * @typedef {Object} ApplyResult
 * @property {boolean} ok
 * @property {'sent'|'prefilled'|'already_applied'} [status]
 * @property {string|null} [profileName] The applicant profile used (null = legacy single profile).
 * @property {string|null} [listingStatus] The listing's status after the call ('applied' once sent).
 * @property {string} [prefillUrl] Only for prefill-mode providers.
 * @property {string} [error]
 */

/**
 * Mark the listing as applied, the same way the status route does (status plus watchlist).
 *
 * Only for a server-side send: a prefilled form is still to be submitted by the user, so it is not
 * an application yet. Failing to set the status must not turn a sent application into a reported
 * failure, so it is logged and swallowed.
 *
 * @param {string} listingId
 * @param {string} userId
 * @returns {boolean} Whether the status was stored.
 */
function markApplied(listingId, userId) {
  try {
    if (setListingStatus(listingId, 'applied') === 0) return false;
    ensureWatch(listingId, userId);
    return true;
  } catch (err) {
    logger.error(`Application sent, but listing ${listingId} could not be marked as applied`, err);
    return false;
  }
}

/**
 * Send or prepare an application for one listing.
 *
 * @param {Object} listing A listing row as `getListingById` returns it.
 * @param {string} userId Owner of the applicant profile.
 * @returns {Promise<ApplyResult>}
 */
export async function applyToListing(listing, userId) {
  const provider = listing.provider;
  if (!isApplySupported(provider)) {
    return { ok: false, error: `Provider '${provider}' does not support one-tap apply` };
  }

  const settings = getUserSettings(userId) ?? {};
  const { name: profileName, profile } = resolveActiveProfileEntry(settings);
  if (!profile) {
    // Never fall back to another profile: that would apply with somebody else's details.
    return {
      ok: false,
      error: profileName
        ? `The active applicant profile '${profileName}' no longer exists. Pick a profile in Settings > Application.`
        : 'No active applicant profile. Pick a profile in Settings > Application.',
    };
  }
  if (!profile.firstName || !profile.email) {
    return { ok: false, error: 'Applicant profile incomplete: at least first name and email are required' };
  }

  const existing = getLatestApplication(listing.id, userId, profileName);
  if (existing?.status === 'sent') {
    return {
      ok: false,
      status: 'already_applied',
      profileName,
      error: profileName
        ? `'${profileName}' has already applied for this listing`
        : 'Application already sent for this listing',
    };
  }

  const entry = SUPPORTED_PROVIDERS[provider];
  const log = (status, error) =>
    logApplication({ listingId: listing.id, userId, profileName, provider, status, error });

  if (entry.mode === 'prefill') {
    const result = await entry.sender({ listing, profile });
    if (!result.ok) {
      log('failed', result.error);
      return { ok: false, profileName, error: result.error };
    }
    log('prefilled');
    return { ok: true, status: 'prefilled', profileName, prefillUrl: result.prefillUrl };
  }

  let letter;
  try {
    letter = await buildApplicationLetter(listing, userId);
  } catch (err) {
    logger.error('Failed to build application letter for one-tap apply', err);
    return { ok: false, profileName, error: 'Failed to build application letter' };
  }

  try {
    const result = await entry.sender({ listing, profile, letterText: letter.text });
    if (!result.ok) {
      log('failed', result.error);
      return { ok: false, profileName, error: result.error };
    }
    log('sent');
    const marked = markApplied(listing.id, userId);
    return {
      ok: true,
      status: 'sent',
      profileName,
      listingStatus: marked ? 'applied' : (listing.status?.status ?? null),
    };
  } catch (err) {
    const msg = err.message || String(err);
    logger.error(`One-tap apply failed for provider '${provider}'`, err);
    log('failed', msg);
    return { ok: false, profileName, error: msg };
  }
}

/**
 * Build the apply action for a listing, to be included in notification emails.
 *
 * A link in an email is a GET without Fredy's session, so it can never call the POST apply route
 * itself. Instead:
 * - 'send' providers link to the listing in Fredy with `?apply=1`, where the user, signed in,
 *   confirms the application (approve-per-listing) and Fredy submits it.
 * - 'prefill' providers link straight to the portal's form, which the user submits there.
 *
 * @param {Object} listing
 * @param {string} baseUrl Fredy's own base URL.
 * @returns {{supported: boolean, mode?: string, applyUrl?: string|null, formUrl?: string|null}}
 */
export function applyActionForEmail(listing, baseUrl) {
  const provider = listing.provider;
  if (!isApplySupported(provider)) return { supported: false };

  const mode = SUPPORTED_PROVIDERS[provider].mode;
  const applyUrl =
    mode === 'send' && baseUrl && listing.id
      ? `${baseUrl.replace(/\/+$/, '')}/#/listings/listing/${encodeURIComponent(listing.id)}?apply=1`
      : null;

  let formUrl = null;
  if (provider === 'stadtUndLand') {
    formUrl = buildStadtUndLandFormUrl(listing);
  } else if (provider === 'adler') {
    formUrl = listing.link;
  }

  return { supported: true, mode, applyUrl, formUrl };
}
