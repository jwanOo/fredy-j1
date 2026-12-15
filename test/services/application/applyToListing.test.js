/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'path';
import { migratedDatabase, sqliteConnectionFor } from '../../mocks/migratedDatabase.js';

/*
 * applyToListing against the production schema, with the network sender and the letter stubbed:
 * which profile is used, what is logged, and what the listing's status becomes.
 */

const root = path.resolve('.');
const LINK = 'https://www.livinginberlin.de/angebot/mieten/test/2700';
const J1 = { firstName: 'J', lastName: 'One', email: 'j1@example.org', phone: '1' };
const RAKAN = { firstName: 'Rakan', lastName: 'R', email: 'rakan@example.org', phone: '2' };

let db;
let sender;
let send;
let settingsStorage;

const listing = () => ({ id: 'l1', provider: 'livingInBerlin', link: LINK, status: null });
const status = () => db.prepare(`SELECT json_extract(status, '$.status') AS s FROM listings WHERE id = 'l1'`).get().s;
const watched = () => db.prepare(`SELECT COUNT(*) AS c FROM watch_list WHERE listing_id = 'l1'`).get().c;
const log = () => db.prepare('SELECT profile_name, status FROM application_log ORDER BY created_at, rowid').all();
const useSettings = (settings) => settingsStorage.upsertSettings(settings, 'alice');

/** Insert a listing row, filling whatever NOT NULL columns the schema has with placeholders. */
function insertListing() {
  const values = { id: 'l1', provider: 'livingInBerlin', link: LINK };
  for (const col of db.prepare(`PRAGMA table_info(listings)`).all()) {
    if (col.notnull && col.dflt_value == null && !col.pk && !(col.name in values)) {
      values[col.name] = /_at$|^is_/.test(col.name) ? 1 : 'x';
    }
  }
  const names = Object.keys(values);
  db.prepare(`INSERT INTO listings (${names.join(', ')}) VALUES (${names.map((n) => '@' + n).join(', ')})`).run(values);
}

beforeEach(async () => {
  db = await migratedDatabase();
  vi.resetModules();
  send = vi.fn(async () => ({ ok: true }));
  vi.doMock(root + '/lib/services/storage/SqliteConnection.js', () => sqliteConnectionFor(() => db));
  vi.doMock(root + '/lib/services/application/senders/livingInBerlin.js', () => ({ sendLivingInBerlin: send }));
  vi.doMock(root + '/lib/services/application/applicationService.js', async (importOriginal) => ({
    ...(await importOriginal()),
    buildApplicationLetter: async () => ({ text: 'Letter' }),
  }));
  sender = await import(root + '/lib/services/application/applicationSender.js');
  settingsStorage = await import(root + '/lib/services/storage/settingsStorage.js');
  db.exec(`INSERT INTO users (id, username, password, is_admin) VALUES ('alice', 'alice', 'x', 0)`);
  insertListing();
});

afterEach(() => db.close());

describe('applyToListing', () => {
  it('marks the listing as applied (and watched) once the application is sent', async () => {
    useSettings({ applicant_profiles: { 'J-1': J1 }, active_profile: 'J-1' });
    const result = await sender.applyToListing(listing(), 'alice');
    expect(result).toMatchObject({ ok: true, status: 'sent', profileName: 'J-1', listingStatus: 'applied' });
    expect(status()).toBe('applied');
    expect(watched()).toBe(1);
  });

  it('applies with the active profile and logs its name', async () => {
    useSettings({ applicant_profiles: { 'J-1': J1, Rakan: RAKAN }, active_profile: 'Rakan' });
    await sender.applyToListing(listing(), 'alice');
    expect(send.mock.calls[0][0].profile).toEqual(RAKAN);
    expect(log()).toEqual([{ profile_name: 'Rakan', status: 'sent' }]);
  });

  it('refuses, without sending, when the active profile no longer exists', async () => {
    // e.g. 'Ahmad' was deleted; the legacy single profile is still stored from before.
    useSettings({ applicant_profile: J1, applicant_profiles: { 'J-1': J1, Rakan: RAKAN }, active_profile: 'Ahmad' });
    const result = await sender.applyToListing(listing(), 'alice');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Ahmad');
    expect(send).not.toHaveBeenCalled();
    expect(status()).toBeNull();
  });

  it('refuses when named profiles exist but none is active, instead of using the legacy profile', async () => {
    useSettings({ applicant_profile: J1, applicant_profiles: { Rakan: RAKAN } });
    expect((await sender.applyToListing(listing(), 'alice')).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('still uses the legacy profile for an account that never created named profiles', async () => {
    useSettings({ applicant_profile: J1 });
    const result = await sender.applyToListing(listing(), 'alice');
    expect(result).toMatchObject({ ok: true, profileName: null });
    expect(log()).toEqual([{ profile_name: null, status: 'sent' }]);
  });

  it('blocks a second application by the same profile, but lets another profile apply', async () => {
    useSettings({ applicant_profiles: { 'J-1': J1, Rakan: RAKAN }, active_profile: 'J-1' });
    await sender.applyToListing(listing(), 'alice');
    expect(await sender.applyToListing(listing(), 'alice')).toMatchObject({ ok: false, status: 'already_applied' });

    useSettings({ active_profile: 'Rakan' });
    expect((await sender.applyToListing(listing(), 'alice')).ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not mark the listing as applied when the portal did not confirm', async () => {
    send.mockResolvedValueOnce({ ok: false, unconfirmed: true, error: 'not confirmed' });
    useSettings({ applicant_profiles: { 'J-1': J1 }, active_profile: 'J-1' });
    const result = await sender.applyToListing(listing(), 'alice');
    expect(result.ok).toBe(false);
    expect(status()).toBeNull();
    expect(log()).toEqual([{ profile_name: 'J-1', status: 'failed' }]);
  });
});
