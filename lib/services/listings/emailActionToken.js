/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * HMAC-signed tokens for one-click email actions (mark as applied, hide).
 *
 * Every notification email can carry links that act on a listing without a session. The token in the
 * URL is signed with the installation's session secret, so it cannot be forged, and it encodes only
 * the listing id, the action, and the user id — enough to perform the write and nothing more.
 *
 * The token has no expiry: a listing found today may sit in the inbox for weeks before the user acts
 * on it. Replaying it is harmless (setting "applied" twice is idempotent, hiding an already-hidden
 * listing changes nothing).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { getOrCreateSessionSecret } from '../storage/settingsStorage.js';

const ALGORITHM = 'sha256';

/**
 * The actions an email link may perform. Kept tight: every value here is a write the public route
 * executes without a session, so adding one is a security decision.
 * @type {Readonly<Record<string, string>>}
 */
export const EMAIL_ACTIONS = Object.freeze({
  APPLIED: 'applied',
  HIDE: 'hide',
});

const VALID_ACTIONS = new Set(Object.values(EMAIL_ACTIONS));

/**
 * Sign a payload into a hex HMAC.
 *
 * @param {string} payload
 * @param {string} secret
 * @returns {string}
 */
function sign(payload, secret) {
  return createHmac(ALGORITHM, secret).update(payload).digest('hex');
}

/**
 * The canonical string that is signed. Changing this format invalidates every token in flight, which
 * is acceptable (the link stops working, the user can still act through the UI) and preferable to
 * carrying a version byte that would complicate every consumer.
 *
 * @param {string} listingId
 * @param {string} action
 * @param {string} userId
 * @returns {string}
 */
function payload(listingId, action, userId) {
  return `${listingId}:${action}:${userId}`;
}

/**
 * Create a signed token for one action on one listing.
 *
 * @param {{listingId: string, action: string, userId: string}} params
 * @returns {Promise<string>} Hex-encoded HMAC signature.
 */
export async function createEmailActionToken({ listingId, action, userId }) {
  if (!listingId || !action || !userId) throw new Error('listingId, action, and userId are required');
  if (!VALID_ACTIONS.has(action)) throw new Error(`Unknown email action: ${action}`);
  const secret = await getOrCreateSessionSecret();
  return sign(payload(listingId, action, userId), secret);
}

/**
 * Verify a token and return the action it authorises, or `null` when the signature is wrong.
 *
 * @param {{listingId: string, action: string, userId: string, token: string}} params
 * @returns {Promise<boolean>}
 */
export async function verifyEmailActionToken({ listingId, action, userId, token }) {
  if (!listingId || !action || !userId || !token) return false;
  if (!VALID_ACTIONS.has(action)) return false;
  const secret = await getOrCreateSessionSecret();
  const expected = sign(payload(listingId, action, userId), secret);
  if (expected.length !== token.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}

/**
 * Build the full URL a user clicks in an email to perform an action.
 *
 * @param {{baseUrl: string, listingId: string, action: string, userId: string, token: string}} params
 * @returns {string}
 */
export function emailActionUrl({ baseUrl, listingId, action, userId, token }) {
  const base = baseUrl.replace(/\/+$/, '');
  const params = new URLSearchParams({ listingId, action, userId, token });
  return `${base}/api/email-action?${params}`;
}
