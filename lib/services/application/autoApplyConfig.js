/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The automatic-application setting, apart from the service that acts on it, so the settings
 * service can validate it without importing the senders and the storage behind them.
 */

/** Settings key holding `{ enabled: boolean, dailyLimit: number }`. */
export const AUTO_APPLY_SETTING = 'auto_apply';

/** Used when the user switched it on without choosing a limit. */
export const DEFAULT_DAILY_LIMIT = 10;

/** The highest daily limit a user may set. Above it a landlord would rightly call it spam. */
export const MAX_DAILY_LIMIT = 50;

/**
 * The user's automatic-application setting, normalised. Off unless explicitly switched on.
 *
 * @param {Record<string, any>|null|undefined} settings The user's settings.
 * @returns {{enabled: boolean, dailyLimit: number}}
 */
export function autoApplyConfig(settings) {
  const raw = settings?.[AUTO_APPLY_SETTING];
  const limit = Number(raw?.dailyLimit);
  return {
    enabled: raw?.enabled === true,
    dailyLimit: Number.isInteger(limit) && limit >= 1 ? Math.min(limit, MAX_DAILY_LIMIT) : DEFAULT_DAILY_LIMIT,
  };
}
