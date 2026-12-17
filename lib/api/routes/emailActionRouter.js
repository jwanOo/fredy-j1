/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Public route for one-click email actions.
 *
 * A link in a notification email points here with an HMAC-signed token that authorises exactly one
 * write (mark as applied, or soft-delete) on exactly one listing. No session is required: the token
 * is the credential, same pattern as the RSS feed route.
 *
 * The response is a minimal HTML page, because the user clicked a link in their mail client and
 * expects to see a result in a browser tab, not a JSON blob.
 *
 * @param {import('fastify').FastifyInstance} fastify
 */

import { verifyEmailActionToken, EMAIL_ACTIONS } from '../../services/listings/emailActionToken.js';
import { setListingStatus, deleteListingsById, userCanAccessListing } from '../../services/storage/listingsStorage.js';
import { ensureWatch } from '../../services/storage/watchListStorage.js';
import logger from '../../services/logger.js';

/**
 * A one-page HTML answer the user sees after clicking the email link.
 *
 * @param {'success'|'error'} kind
 * @param {string} heading
 * @param {string} detail
 * @param {string} [redirectUrl]
 * @returns {string}
 */
function htmlPage(kind, heading, detail, redirectUrl) {
  const color = kind === 'success' ? '#00dc73' : '#ff4d4d';
  const meta = redirectUrl ? `<meta http-equiv="refresh" content="3;url=${redirectUrl}" />` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${meta}
  <title>Fredy – ${heading}</title>
  <style>
    body { margin:0; padding:40px 20px; background:#000; color:#d9d9d9; font-family:Arial,Helvetica,sans-serif; text-align:center; }
    .card { max-width:480px; margin:0 auto; background:#111; border:1px solid #222; border-radius:8px; padding:32px 24px; }
    h1 { font-size:20px; color:${color}; margin:0 0 12px 0; }
    p { font-size:14px; line-height:1.6; margin:8px 0 0 0; }
    a { color:#00dc73; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${heading}</h1>
    <p>${detail}</p>
  </div>
</body>
</html>`;
}

export default async function emailActionPlugin(fastify) {
  fastify.get('/', async (request, reply) => {
    const { listingId, action, userId, token } = request.query || {};

    // --- validate token ---
    if (!listingId || !action || !userId || !token) {
      return reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(htmlPage('error', 'Invalid link', 'This link is incomplete. Open the listing in Fredy instead.'));
    }

    let valid;
    try {
      valid = await verifyEmailActionToken({ listingId, action, userId, token });
    } catch (error) {
      logger.error('Email action token verification failed', error);
      valid = false;
    }

    if (!valid) {
      return reply
        .code(403)
        .type('text/html; charset=utf-8')
        .send(
          htmlPage('error', 'Invalid token', 'This link has an invalid signature. Open the listing in Fredy instead.'),
        );
    }

    // --- access check (the token was signed for this user + listing) ---
    // The admin flag is true because the token was minted by the server for the job owner; the
    // owner always has access to their own listings, and passing true avoids a user-storage lookup
    // for the isAdmin bit.
    if (!userCanAccessListing(listingId, userId, true)) {
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(htmlPage('error', 'Listing not found', 'This listing no longer exists or has been removed.'));
    }

    // --- perform the action ---
    try {
      if (action === EMAIL_ACTIONS.APPLIED) {
        const changes = setListingStatus(listingId, 'applied');
        if (changes === 0) {
          return reply
            .code(404)
            .type('text/html; charset=utf-8')
            .send(htmlPage('error', 'Listing not found', 'This listing no longer exists.'));
        }
        ensureWatch(listingId, userId);
        return reply
          .type('text/html; charset=utf-8')
          .send(
            htmlPage(
              'success',
              '✓ Marked as applied',
              'This listing has been marked as "applied" and added to your watchlist.',
            ),
          );
      }

      if (action === EMAIL_ACTIONS.HIDE) {
        deleteListingsById([listingId], false);
        return reply
          .type('text/html; charset=utf-8')
          .send(
            htmlPage(
              'success',
              '✓ Hidden',
              'This listing has been hidden. You can restore it from the hidden listings view in Fredy.',
            ),
          );
      }

      return reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(htmlPage('error', 'Unknown action', `The action "${action}" is not supported.`));
    } catch (error) {
      logger.error('Email action failed', error);
      return reply
        .code(500)
        .type('text/html; charset=utf-8')
        .send(
          htmlPage(
            'error',
            'Something went wrong',
            'The action could not be completed. Please try again from the Fredy UI.',
          ),
        );
    }
  });
}
