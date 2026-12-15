/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Provider health (j1 fork): notice when a portal stops answering, and say so.
 *
 * Before this a blocked or broken provider ended every run in "no new listings", exactly like a
 * quiet one, and nobody found out for days. Now each provider run is recorded (raw result count,
 * duration, error), and when a provider fails or returns nothing for {@link ALERT_AFTER_EMPTY_RUNS}
 * runs in a row, the job owner is told once - over the job's own notification channels and as a
 * browser push - and told again only after it recovered and broke again.
 *
 * Nothing in here may cost a job run anything: every step is wrapped and logged.
 */

import logger from '../logger.js';
import { recordProviderRun, markProviderAlerted } from '../storage/providerHealthStorage.js';
import { getJob } from '../storage/jobStorage.js';
import { getSettings } from '../storage/settingsStorage.js';
import * as notify from '../../notification/notify.js';
import { sendPushToUser } from '../push/webPushService.js';
import { ALERT_AFTER_EMPTY_RUNS } from './providerHealthThreshold.js';

export { ALERT_AFTER_EMPTY_RUNS };

/**
 * Whether a stored health row calls for an alert now.
 *
 * @param {Object|null} row As `recordProviderRun` returns it.
 * @param {number} [threshold]
 * @returns {boolean}
 */
export function needsAlert(row, threshold = ALERT_AFTER_EMPTY_RUNS) {
  return row != null && row.consecutive_empty >= threshold && row.alerted_at == null;
}

/**
 * The alert, worded for a person.
 *
 * @param {Object} row
 * @param {string} providerName
 * @returns {{title: string, body: string}}
 */
export function alertText(row, providerName) {
  const reason = row.last_error
    ? `the last ${row.consecutive_empty} searches failed (${row.last_error})`
    : `the last ${row.consecutive_empty} searches returned no results at all`;
  const lastGood = row.last_success_at
    ? ` Last good result: ${new Date(row.last_success_at).toISOString().replace('T', ' ').slice(0, 16)} UTC.`
    : '';
  return {
    title: `⚠️ ${providerName} looks broken or blocked`,
    body: `Fredy is not getting listings from ${providerName}: ${reason}.${lastGood} Check the search URL in the job, or whether the portal is blocking Fredy.`,
  };
}

/**
 * Record one provider run and alert the job owner when the provider has gone quiet.
 *
 * @param {Object} run
 * @param {string} run.jobId
 * @param {string} run.providerId
 * @param {string} [run.providerName]
 * @param {number} run.durationMs
 * @param {number} run.rawCount
 * @param {number} [run.newCount]
 * @param {string|null} [run.error]
 * @returns {Promise<void>}
 */
export async function trackProviderRun({
  jobId,
  providerId,
  providerName,
  durationMs,
  rawCount,
  newCount = 0,
  error = null,
}) {
  let row;
  try {
    row = recordProviderRun({ jobId, providerId, durationMs, rawCount, newCount, error });
  } catch (err) {
    logger.warn(`Could not record the health of provider '${providerId}'`, err);
    return;
  }
  if (!needsAlert(row)) return;

  const name = providerName || providerId;
  const { title, body } = alertText(row, name);
  logger.warn(`${title}: ${body}`);
  try {
    // Marked first: a channel that throws must not turn this into an alert every run.
    markProviderAlerted(jobId, providerId);
    const job = getJob(jobId);
    const baseUrl = (await getSettings())?.baseUrl ?? '';
    const jobsUrl = baseUrl ? `${baseUrl.replace(/\/+$/, '')}/#/jobs` : '';
    if (Array.isArray(job?.notificationAdapter) && job.notificationAdapter.length > 0) {
      // Adapters only know how to send listings, so the alert travels as one: its title is what
      // every adapter shows. Same pattern as the price change fallback in notify.js.
      const alert = {
        id: `health-${providerId}`,
        title: `${title} - ${body}`,
        link: jobsUrl,
        address: '',
        price: '',
        size: '',
      };
      const results = await Promise.allSettled(notify.send(name, [alert], job.notificationAdapter, jobId, baseUrl));
      for (const result of results) {
        if (result.status === 'rejected') logger.warn('A channel could not deliver the provider alert', result.reason);
      }
    }
    if (job?.userId) {
      await sendPushToUser(job.userId, { title, body, url: jobsUrl || '/', tag: `provider-health-${providerId}` });
    }
  } catch (err) {
    logger.warn(`Could not send the alert for provider '${providerId}'`, err);
  }
}
