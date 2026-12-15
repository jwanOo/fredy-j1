/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Runs in a row with an error or zero raw results before a provider counts as broken (j1 fork).
 *
 * Three runs at a 15 minute interval are 45 minutes: long enough that a single hiccup at the portal
 * never alerts, short enough that a blocked source is noticed the same morning. Its own module so
 * the dashboard can read it without importing the notification code behind the alert.
 */
export const ALERT_AFTER_EMPTY_RUNS = 3;
