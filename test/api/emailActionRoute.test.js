/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import Fastify from 'fastify';

let db;

vi.mock('../../lib/services/storage/SqliteConnection.js', () => ({
  default: {
    query: (sql, params = {}) => db.prepare(sql).all(params),
    execute: (sql, params = {}) => db.prepare(sql).run(params),
    withTransaction: (cb) => db.transaction(() => cb(db))(),
  },
}));

vi.mock('../../lib/services/similarity-check/similarityCache.js', () => ({
  addEntry: vi.fn(),
  removeEntry: vi.fn(),
  readmitDuplicates: vi.fn(),
}));

const TEST_SECRET = 'test-secret-for-email-actions-unit-test-only';

vi.mock('../../lib/services/storage/settingsStorage.js', () => ({
  getSettings: vi.fn(async () => ({ baseUrl: 'https://fredy.example' })),
  getOrCreateSessionSecret: vi.fn(async () => TEST_SECRET),
}));

const { createEmailActionToken, verifyEmailActionToken, emailActionUrl, EMAIL_ACTIONS } =
  await import('../../lib/services/listings/emailActionToken.js');
const emailActionPlugin = (await import('../../lib/api/routes/emailActionRouter.js')).default;

function createTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, name TEXT UNIQUE, value TEXT, create_date INTEGER, user_id TEXT);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, userId TEXT);
    CREATE TABLE IF NOT EXISTS listings (
      id TEXT PRIMARY KEY, job_id TEXT, provider TEXT DEFAULT '', title TEXT DEFAULT '',
      address TEXT DEFAULT '', link TEXT DEFAULT '', price REAL DEFAULT 0, size REAL DEFAULT 0,
      rooms REAL DEFAULT 0, image_url TEXT, latitude REAL DEFAULT 0, longitude REAL DEFAULT 0,
      created_at INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1, manually_deleted INTEGER DEFAULT 0,
      status TEXT, scam_override TEXT
    );
    CREATE TABLE IF NOT EXISTS listing_watches (listing_id TEXT, user_id TEXT, created_at INTEGER DEFAULT 0, PRIMARY KEY (listing_id, user_id));
    CREATE TABLE IF NOT EXISTS watch_list (id TEXT PRIMARY KEY, listing_id TEXT, user_id TEXT, UNIQUE(listing_id, user_id));
  `);
}

function seedListing(id = 'L1', jobId = 'J1') {
  db.prepare(`INSERT OR IGNORE INTO jobs (id, userId) VALUES (?, ?)`).run(jobId, 'U1');
  db.prepare(
    `INSERT OR IGNORE INTO listings (id, job_id, provider, title, created_at, is_active, manually_deleted)
     VALUES (?, ?, 'test', 'Test listing', ${Date.now()}, 1, 0)`,
  ).run(id, jobId);
}

async function buildApp() {
  const app = Fastify();
  await app.register(emailActionPlugin, { prefix: '/api/email-action' });
  await app.ready();
  return app;
}

let app;

beforeEach(async () => {
  db = new Database(':memory:');
  createTables();
  app = await buildApp();
});

afterEach(async () => {
  await app?.close();
  db?.close();
});

describe('emailActionToken', () => {
  it('creates and verifies a valid token', async () => {
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(0);
    expect(await verifyEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1', token })).toBe(
      true,
    );
  });

  it('rejects a token with wrong listing id', async () => {
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    expect(await verifyEmailActionToken({ listingId: 'L2', action: EMAIL_ACTIONS.APPLIED, userId: 'U1', token })).toBe(
      false,
    );
  });

  it('rejects a token with wrong action', async () => {
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    expect(await verifyEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.HIDE, userId: 'U1', token })).toBe(
      false,
    );
  });

  it('rejects a token with wrong user id', async () => {
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    expect(await verifyEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U2', token })).toBe(
      false,
    );
  });

  it('rejects a fabricated token', async () => {
    expect(
      await verifyEmailActionToken({
        listingId: 'L1',
        action: EMAIL_ACTIONS.APPLIED,
        userId: 'U1',
        token: 'deadbeef1234567890abcdef1234567890abcdef1234567890abcdef12345678',
      }),
    ).toBe(false);
  });

  it('rejects empty inputs', async () => {
    expect(
      await verifyEmailActionToken({ listingId: '', action: EMAIL_ACTIONS.APPLIED, userId: 'U1', token: 'x' }),
    ).toBe(false);
    expect(await verifyEmailActionToken({ listingId: 'L1', action: '', userId: 'U1', token: 'x' })).toBe(false);
    expect(
      await verifyEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: '', token: 'x' }),
    ).toBe(false);
  });

  it('rejects an unknown action on creation', async () => {
    await expect(createEmailActionToken({ listingId: 'L1', action: 'nuke', userId: 'U1' })).rejects.toThrow(
      'Unknown email action',
    );
  });

  it('builds a well-formed URL', () => {
    const url = emailActionUrl({
      baseUrl: 'https://fredy.example',
      listingId: 'L1',
      action: EMAIL_ACTIONS.APPLIED,
      userId: 'U1',
      token: 'abc123',
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/email-action');
    expect(parsed.searchParams.get('listingId')).toBe('L1');
    expect(parsed.searchParams.get('action')).toBe('applied');
    expect(parsed.searchParams.get('token')).toBe('abc123');
  });

  it('strips trailing slashes from baseUrl', () => {
    const url = emailActionUrl({
      baseUrl: 'https://fredy.example///',
      listingId: 'L1',
      action: EMAIL_ACTIONS.HIDE,
      userId: 'U1',
      token: 'tok',
    });
    expect(url).toMatch(/^https:\/\/fredy\.example\/api\/email-action\?/);
  });
});

describe('GET /api/email-action', () => {
  it('marks a listing as applied with a valid token', async () => {
    seedListing('L1');
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    const res = await app.inject({
      method: 'GET',
      url: `/api/email-action?listingId=L1&action=applied&userId=U1&token=${token}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Marked as applied');
    const row = db.prepare(`SELECT status FROM listings WHERE id = 'L1'`).get();
    expect(JSON.parse(row.status).status).toBe('applied');
    expect(db.prepare(`SELECT * FROM watch_list WHERE listing_id = 'L1' AND user_id = 'U1'`).get()).toBeTruthy();
  });

  it('soft-deletes a listing with a valid hide token', async () => {
    seedListing('L1');
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.HIDE, userId: 'U1' });
    const res = await app.inject({
      method: 'GET',
      url: `/api/email-action?listingId=L1&action=hide&userId=U1&token=${token}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Hidden');
    expect(db.prepare(`SELECT manually_deleted FROM listings WHERE id = 'L1'`).get().manually_deleted).toBe(1);
  });

  it('rejects an invalid token', async () => {
    seedListing('L1');
    const res = await app.inject({
      method: 'GET',
      url: `/api/email-action?listingId=L1&action=applied&userId=U1&token=bad`,
    });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('Invalid token');
  });

  it('rejects missing parameters', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/email-action?listingId=L1&action=applied` });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('Invalid link');
  });

  it('returns 404 for a non-existent listing', async () => {
    const token = await createEmailActionToken({ listingId: 'GONE', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    const res = await app.inject({
      method: 'GET',
      url: `/api/email-action?listingId=GONE&action=applied&userId=U1&token=${token}`,
    });
    expect(res.statusCode).toBe(404);
  });

  it('is idempotent: marking applied twice succeeds', async () => {
    seedListing('L1');
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    const url = `/api/email-action?listingId=L1&action=applied&userId=U1&token=${token}`;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
  });

  it('is idempotent: hiding twice succeeds', async () => {
    seedListing('L1');
    const token = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.HIDE, userId: 'U1' });
    const url = `/api/email-action?listingId=L1&action=hide&userId=U1&token=${token}`;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
  });

  it('a token for one action cannot be used for another', async () => {
    seedListing('L1');
    const t = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    const res = await app.inject({
      method: 'GET',
      url: `/api/email-action?listingId=L1&action=hide&userId=U1&token=${t}`,
    });
    expect(res.statusCode).toBe(403);
  });

  it('a token for one listing cannot be reused for another', async () => {
    seedListing('L1');
    seedListing('L2');
    const t = await createEmailActionToken({ listingId: 'L1', action: EMAIL_ACTIONS.APPLIED, userId: 'U1' });
    const res = await app.inject({
      method: 'GET',
      url: `/api/email-action?listingId=L2&action=applied&userId=U1&token=${t}`,
    });
    expect(res.statusCode).toBe(403);
  });
});
