/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import SqliteConnection from './SqliteConnection.js';

/**
 * Per job and provider: what the last run returned. See migration 1002.provider-health.js.
 */

/**
 * @typedef {Object} ProviderRun
 * @property {string} jobId
 * @property {string} providerId
 * @property {number} durationMs
 * @property {number} rawCount Listings the portal returned, before any filter.
 * @property {number} [newCount] Listings that were new after every filter.
 * @property {string|null} [error] Why the run failed, null when it did not.
 * @property {number} [now]
 */

/**
 * Record one provider run and return the row as it is now stored.
 *
 * A run counts as empty when it failed or the portal returned nothing; `consecutive_empty` grows
 * with every such run and is reset by the first healthy one.
 *
 * @param {ProviderRun} run
 * @returns {Object} The stored row.
 */
export function recordProviderRun({
  jobId,
  providerId,
  durationMs,
  rawCount,
  newCount = 0,
  error = null,
  now = Date.now(),
}) {
  const empty = error != null || rawCount === 0;
  SqliteConnection.execute(
    `INSERT INTO provider_health (job_id, provider_id, last_run_at, last_duration_ms, last_raw_count, last_new_count,
                                  last_error, last_success_at, consecutive_empty, alerted_at)
     VALUES (@jobId, @providerId, @now, @durationMs, @rawCount, @newCount, @error,
             CASE WHEN @empty = 1 THEN NULL ELSE @now END, @emptyIncrement, NULL)
     ON CONFLICT(job_id, provider_id) DO UPDATE SET
       last_run_at       = @now,
       last_duration_ms  = @durationMs,
       last_raw_count    = @rawCount,
       last_new_count    = @newCount,
       last_error        = @error,
       last_success_at   = CASE WHEN @empty = 1 THEN provider_health.last_success_at ELSE @now END,
       consecutive_empty = CASE WHEN @empty = 1 THEN provider_health.consecutive_empty + 1 ELSE 0 END,
       alerted_at        = CASE WHEN @empty = 1 THEN provider_health.alerted_at ELSE NULL END`,
    {
      jobId,
      providerId,
      now,
      durationMs: Math.max(0, Math.round(durationMs)),
      rawCount,
      newCount,
      error: error == null ? null : String(error).slice(0, 500),
      empty: empty ? 1 : 0,
      emptyIncrement: empty ? 1 : 0,
    },
  );
  return getProviderHealth(jobId, providerId);
}

/**
 * @param {string} jobId
 * @param {string} providerId
 * @returns {Object|null}
 */
export function getProviderHealth(jobId, providerId) {
  return (
    SqliteConnection.query(`SELECT * FROM provider_health WHERE job_id = @jobId AND provider_id = @providerId`, {
      jobId,
      providerId,
    })[0] ?? null
  );
}

/**
 * Every provider row of the given jobs.
 *
 * @param {string[]} jobIds
 * @returns {Object[]}
 */
export function getProviderHealthForJobs(jobIds) {
  if (!Array.isArray(jobIds) || jobIds.length === 0) return [];
  const params = Object.fromEntries(jobIds.map((id, i) => [`j${i}`, id]));
  const placeholders = jobIds.map((_, i) => `@j${i}`).join(', ');
  return SqliteConnection.query(
    `SELECT * FROM provider_health WHERE job_id IN (${placeholders}) ORDER BY job_id, provider_id`,
    params,
  );
}

/**
 * Remember that the alert for this provider went out, so it is not repeated every run.
 *
 * @param {string} jobId
 * @param {string} providerId
 * @param {number} [now]
 * @returns {void}
 */
export function markProviderAlerted(jobId, providerId, now = Date.now()) {
  SqliteConnection.execute(
    `UPDATE provider_health SET alerted_at = @now WHERE job_id = @jobId AND provider_id = @providerId`,
    { jobId, providerId, now },
  );
}
