/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Records which applicant profile an application went out as.
 *
 * One Fredy user can hold several applicant profiles (people applying with their own contact
 * details and letter). Without the profile name the log could not say who applied, and the
 * "already applied" guard would stop a second person from applying to a flat the first one did.
 *
 * Rows from before this migration keep `profile_name` NULL: they were sent with the single legacy
 * profile.
 *
 * Numbered 1000+ so it can never collide with a migration upstream Fredy adds later. It was
 * `64.application-log-profile.js` before; a database that ran it under that name runs it again
 * under this one, so it checks for the column instead of assuming it is missing.
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {void}
 */
export function up(db) {
  const hasColumn = db
    .prepare(`PRAGMA table_info(application_log)`)
    .all()
    .some((column) => column.name === 'profile_name');
  if (!hasColumn) {
    db.exec(`ALTER TABLE application_log ADD COLUMN profile_name TEXT;`);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_application_log_listing_profile
      ON application_log (listing_id, user_id, profile_name);
  `);
}
