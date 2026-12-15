/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { randomUUID } from 'node:crypto';
import SqliteConnection from './SqliteConnection.js';

const COLUMNS = 'id, listing_id, user_id, profile_name, provider, status, error, created_at';

/**
 * @param {Object} params
 * @param {string} params.listingId
 * @param {string} params.userId
 * @param {string|null} [params.profileName] The applicant profile the application went out as;
 *   null for the single legacy profile.
 * @param {string} params.provider
 * @param {'sent'|'failed'|'prefilled'} params.status
 * @param {string} [params.error]
 * @returns {string} The new row's id.
 */
export function logApplication({ listingId, userId, profileName = null, provider, status, error }) {
  const id = randomUUID();
  SqliteConnection.execute(
    `INSERT INTO application_log (id, listing_id, user_id, profile_name, provider, status, error, created_at)
     VALUES (@id, @listingId, @userId, @profileName, @provider, @status, @error, @createdAt)`,
    {
      id,
      listingId,
      userId,
      profileName: profileName ?? null,
      provider,
      status,
      error: error ?? null,
      createdAt: Date.now(),
    },
  );
  return id;
}

/**
 * The most recent attempt for one listing by one applicant profile.
 *
 * Per profile, not per user: several people sharing a Fredy account may each apply to the same
 * flat. `IS` rather than `=`, so the legacy profile (`null`) matches its own rows.
 *
 * @param {string} listingId
 * @param {string} userId
 * @param {string|null} [profileName]
 * @returns {Object|null} The most recent application log entry, or null.
 */
export function getLatestApplication(listingId, userId, profileName = null) {
  return (
    SqliteConnection.query(
      `SELECT ${COLUMNS}
       FROM application_log
       WHERE listing_id = @listingId AND user_id = @userId AND profile_name IS @profileName
       ORDER BY created_at DESC
       LIMIT 1`,
      { listingId, userId, profileName: profileName ?? null },
    )[0] ?? null
  );
}

/**
 * How many applications a user's profiles have actually sent since a point in time.
 *
 * Counts only `sent`: a failed or prefilled attempt never reached a landlord. Used by automatic
 * applications to keep to the user's daily limit.
 *
 * @param {string} userId
 * @param {number} sinceMs Epoch milliseconds.
 * @returns {number}
 */
export function countSentApplicationsSince(userId, sinceMs) {
  return (
    SqliteConnection.query(
      `SELECT COUNT(*) AS c FROM application_log
       WHERE user_id = @userId AND status = 'sent' AND created_at >= @sinceMs`,
      { userId, sinceMs },
    )[0]?.c ?? 0
  );
}

/**
 * @param {string} userId
 * @param {number} [limit=50]
 * @returns {Object[]}
 */
export function getApplicationLog(userId, limit = 50) {
  return SqliteConnection.query(
    `SELECT ${COLUMNS}
     FROM application_log
     WHERE user_id = @userId
     ORDER BY created_at DESC
     LIMIT @limit`,
    { userId, limit },
  );
}
