/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Tracks applications sent through the one-tap apply feature.
 *
 * One row per attempt. `status` is 'sent', 'failed', or 'prefilled' (opened a prefilled form for
 * the user to submit). The listing's provider determines which sender handled it.
 *
 * Numbered 1000+ (j1 fork) so it never collides with a migration upstream Fredy adds later. It was
 * `63.application-log.js` before; everything here is `IF NOT EXISTS`, so a database that ran it
 * under that name runs it again harmlessly.
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {void}
 */
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS application_log (
      id          TEXT PRIMARY KEY,
      listing_id  TEXT NOT NULL,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider    TEXT NOT NULL,
      status      TEXT NOT NULL CHECK(status IN ('sent', 'failed', 'prefilled')),
      error       TEXT,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_application_log_listing ON application_log (listing_id);
    CREATE INDEX IF NOT EXISTS idx_application_log_user ON application_log (user_id);
  `);
}
