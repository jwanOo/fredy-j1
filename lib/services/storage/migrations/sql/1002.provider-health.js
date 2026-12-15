/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * How each provider of each job did on its last runs (j1 fork).
 *
 * A blocked portal and a quiet one looked the same before this: both ended in "no new listings".
 * One row per job and provider, overwritten on every run, so it stays small:
 *
 * - `last_raw_count` is what the portal returned before any filter. Zero means it answered with
 *   nothing at all, which a real search for Berlin rentals never does for long.
 * - `consecutive_empty` counts runs in a row with an error or zero raw results. The alert fires
 *   when it reaches the threshold and is not repeated until the provider recovers.
 * - `alerted_at` is set when the alert went out and cleared on recovery.
 *
 * Numbered 1000+ so it can never collide with a migration upstream Fredy adds later.
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {void}
 */
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_health (
      job_id             TEXT    NOT NULL,
      provider_id        TEXT    NOT NULL,
      last_run_at        INTEGER NOT NULL,
      last_duration_ms   INTEGER NOT NULL,
      last_raw_count     INTEGER NOT NULL,
      last_new_count     INTEGER NOT NULL DEFAULT 0,
      last_error         TEXT,
      last_success_at    INTEGER,
      consecutive_empty  INTEGER NOT NULL DEFAULT 0,
      alerted_at         INTEGER,
      PRIMARY KEY (job_id, provider_id)
    );
  `);
}
