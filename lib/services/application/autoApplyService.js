/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Automatic applications: new listings are applied to as soon as a job run finds them.
 *
 * Opt-in per user (`auto_apply` setting, off by default) and only for providers whose application
 * Fredy submits itself (`send` mode, today Living in Berlin). Portals that need a click on their own
 * form (Adler, Stadt und Land) cannot be automated and keep their "Apply" button.
 *
 * The listing has already passed every filter of the job by the time it gets here, so the job's
 * criteria (rooms, size, rent, area, commute) are the criteria for applying. On top of them:
 * - a daily limit, counted over the last 24 hours of applications actually sent,
 * - listings with scam signals are skipped unless the user marked them as safe,
 * - the active applicant profile is used, with every check one-tap apply makes (no fallback to
 *   another person's details, no second application by the same profile).
 *
 * Nothing here may cost the user the notification: every failure is logged and swallowed.
 */

import logger from '../logger.js';
import { getUserSettings } from '../storage/settingsStorage.js';
import { getListingById } from '../storage/listingsStorage.js';
import { countSentApplicationsSince } from '../storage/applicationLogStorage.js';
import { applyModeFor, applyToListing } from './applicationSender.js';
import { autoApplyConfig } from './autoApplyConfig.js';

export { AUTO_APPLY_SETTING, DEFAULT_DAILY_LIMIT, MAX_DAILY_LIMIT, autoApplyConfig } from './autoApplyConfig.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a listing carries scam signals the user has not overruled.
 *
 * @param {Object} row A listing row.
 * @returns {boolean}
 */
function looksLikeScam(row) {
  if (row?.scam_override === 'safe') return false;
  if (row?.scam_override === 'scam') return true;
  return Array.isArray(row?.scam_signals) && row.scam_signals.length > 0;
}

/**
 * Apply to the new listings of one provider run, if the job owner switched it on.
 *
 * @param {Object[]} listings New listings of this run, already stored (they carry their row id).
 * @param {string} providerId The provider that found them.
 * @param {string|null|undefined} userId The job owner.
 * @param {Object} [deps] Injectable for the tests.
 * @param {() => number} [deps.now]
 * @returns {Promise<Map<string, {ok: boolean, profileName?: string|null, error?: string}>>} Results
 *   by listing id, only for the listings an application was attempted for.
 */
export async function autoApplyNewListings(listings, providerId, userId, { now = Date.now } = {}) {
  const results = new Map();
  if (!userId || !Array.isArray(listings) || listings.length === 0) return results;
  if (applyModeFor(providerId) !== 'send') return results;

  const config = autoApplyConfig(getUserSettings(userId));
  if (!config.enabled) return results;

  let remaining = config.dailyLimit - countSentApplicationsSince(userId, now() - DAY_MS);
  for (const listing of listings) {
    if (remaining <= 0) {
      logger.info(`Automatic applications: daily limit of ${config.dailyLimit} reached, not applying to the rest`);
      break;
    }
    try {
      // The stored row, not the parsed listing: the letter reads fields (deal type, job name) only
      // the row has, and it is the same input a click on "Quick Apply" uses.
      const row = getListingById(listing.id, userId, true, { includeGeometry: false });
      if (!row || row.is_active === 0) continue;
      if (looksLikeScam(row)) {
        logger.info(`Automatic applications: skipping listing ${row.id}, it has scam signals`);
        continue;
      }
      const result = await applyToListing(row, userId);
      if (result.status === 'already_applied') continue;
      results.set(listing.id, { ok: result.ok, profileName: result.profileName ?? null, error: result.error });
      if (result.ok) {
        remaining--;
        logger.info(`Automatic application sent for listing ${row.id} as '${result.profileName ?? 'default profile'}'`);
      } else {
        logger.warn(`Automatic application failed for listing ${row.id}: ${result.error}`);
        // A missing or incomplete profile fails every listing alike; trying the rest is noise.
        if (/applicant profile/i.test(result.error ?? '')) break;
      }
    } catch (err) {
      logger.error(`Automatic application crashed for listing ${listing?.id}`, err);
    }
  }
  return results;
}
