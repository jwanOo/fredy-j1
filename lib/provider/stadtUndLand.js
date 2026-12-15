/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * STADT UND LAND (stadtundland.de), one of Berlin's six municipal housing companies, which lists
 * its vacant flats on its own website.
 *
 * The search page is a Next.js app that reads its results from a small JSON api, ten flats per
 * request, walked with `offset` until the reported `count` is reached. Every result already
 * carries the address, size, rooms, Kaltmiete and Warmmiete, so no detail page is needed and
 * nothing needs a browser. The website's robots.txt allows every path.
 *
 * The api is not filtered here: the job's own filters (price, rooms, size) do that, and the whole
 * offer is a few dozen flats.
 *
 *   https://www.stadtundland.de/wohnungssuche
 */

import { buildHash, isOneOf } from '../utils.js';
import { extractNumber } from '../utils/extract-number.js';
import logger from '../services/logger.js';
/** @import { ParsedListing } from '../types/listing.js' */
/** @import { ProviderConfig } from '../types/providerConfig.js' */

const BASE_URL = 'https://www.stadtundland.de/';
/** The api the search page itself asks; answers POST `{offset, cat}` with `{data, count}`. */
export const SEARCH_API = 'https://d2396ha8oiavw0.cloudfront.net/sul-main/immoSearch';
/** Pictures are served from the same CloudFront distribution, under the result's `image.filename`. */
const IMAGE_BASE = 'https://d2396ha8oiavw0.cloudfront.net/';
/** The api answers ten results per request. */
const PAGE_SIZE = 10;
/** A guard against an api that never stops reporting more results: 30 pages are 300 flats. */
const MAX_PAGES = 30;
const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'de-DE,de;q=0.9',
  'Content-Type': 'application/json',
  Origin: 'https://www.stadtundland.de',
  Referer: 'https://www.stadtundland.de/',
};

const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * A figure of the api, which spells money the German way ("1.216,66") and sizes and rooms with a
 * decimal point ("72.68", "2.00").
 *
 * @param {string|number|null|undefined} value
 * @returns {number|null}
 */
export function toNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return extractNumber(String(value));
}

/**
 * The advert's page on the website. The object number holds slashes, which the site expects
 * percent-encoded ("1050%2F8119%2F00207").
 *
 * @param {string} immoNumber
 * @returns {string}
 */
export function detailLink(immoNumber) {
  return `${BASE_URL}wohnungssuche/${encodeURIComponent(immoNumber)}`;
}

/**
 * One page of results.
 *
 * @param {number} offset
 * @returns {Promise<{data: any[], count: number}|null>} The page, or null when it could not be read.
 */
async function fetchPage(offset) {
  try {
    const response = await fetch(SEARCH_API, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: HEADERS,
      body: JSON.stringify({ offset, cat: 'wohnung' }),
    });
    if (!response.ok) {
      logger.warn(`stadtUndLand: search api answered ${response.status}`);
      return null;
    }
    const json = await response.json();
    return { data: Array.isArray(json?.data) ? json.data : [], count: Number(json?.count) || 0 };
  } catch (error) {
    logger.warn(`stadtUndLand: request failed: ${error.message}`);
    return null;
  }
}

/**
 * Every flat on offer, read page by page.
 *
 * The job's URL is the website's search page; the api behind it is the same for every search, so
 * the URL itself is not read.
 *
 * @returns {Promise<Object[]>} The raw api results, each object number once.
 */
async function getListings() {
  const seen = new Set();
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchPage(page * PAGE_SIZE);
    if (result == null) break;
    let added = 0;
    for (const row of result.data) {
      const id = row?.details?.immoNumber;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push(row);
      added++;
    }
    // Stop at the reported total, on a short page, or when a page brought nothing new.
    if (added === 0 || result.data.length < PAGE_SIZE || rows.length >= result.count) break;
  }
  return rows;
}

/**
 * @param {any} o One result of the api.
 * @returns {ParsedListing}
 */
function normalize(o) {
  const address = o.address ?? {};
  const details = o.details ?? {};
  const costs = o.costs ?? {};
  const cold = toNumber(costs.coldRent);
  const warm = toNumber(costs.totalRent) ?? toNumber(costs.warmRent);
  const additional = toNumber(costs.additionalCosts);
  const heating = toNumber(costs.heatingCosts);
  const charges = additional != null || heating != null ? (additional ?? 0) + (heating ?? 0) : null;
  const street = clean([address.street, address.house_number].filter(Boolean).join(' '));
  const city = clean([address.postal_code, address.city].filter(Boolean).join(' '));
  const extras = [
    address.precinct ? `Wohngebiet: ${clean(address.precinct)}` : null,
    cold != null ? `Kaltmiete ${cold} €` : null,
    toNumber(costs.deposit) != null ? `Kaution ${toNumber(costs.deposit)} €` : null,
    details.barrierFree ? 'barrierefrei' : null,
    details.seniorsFriendly ? 'seniorengerecht' : null,
  ].filter(Boolean);
  const title = clean(o.headline) || 'Wohnung';
  return {
    // The company's object number: a corrected rent is the same advert, not a new one.
    id: buildHash('stadtUndLand', details.immoNumber),
    link: detailLink(details.immoNumber),
    title,
    ...(warm != null
      ? { price: warm, chargesIncluded: true, ...(charges != null ? { charges } : {}) }
      : { price: cold, chargesIncluded: false }),
    size: toNumber(details.livingSpace),
    rooms: toNumber(details.rooms),
    address: [street, city].filter(Boolean).join(', ') || null,
    image: o.image?.filename ? `${IMAGE_BASE}${o.image.filename}` : null,
    description: [title, ...extras].join(' · '),
  };
}

/**
 * The page of an advert that was let shows no object facts any more.
 *
 * @param {string} link
 * @returns {Promise<number>} 1 online, 0 gone, -1 unknown.
 */
async function activityProbe(link) {
  try {
    const response = await fetch(link, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { 'User-Agent': HEADERS['User-Agent'], 'Accept-Language': HEADERS['Accept-Language'] },
    });
    if (response.status === 404 || response.status === 410) return 0;
    if (!response.ok) return -1;
    return /Gesamtmiete|Kaltmiete/.test(await response.text()) ? 1 : 0;
  } catch {
    return -1;
  }
}

/**
 * @param {ParsedListing} o
 * @param {string[]} appliedBlackList
 * @returns {boolean}
 */
function applyBlacklist(o, appliedBlackList) {
  return !isOneOf(o.title, appliedBlackList) && !isOneOf(o.description, appliedBlackList);
}

/** @type {ProviderConfig} */
const config = {
  url: null,
  requiredFieldNames: ['id', 'link', 'title', 'price', 'size', 'rooms', 'address', 'image', 'description'],
  crawlContainer: null,
  crawlFields: {},
  // The api has no sort order; every flat is read on each run anyway.
  sortByDateParam: null,
  priceRangeParams: null,
  getListings,
  activityProbe,
  normalize,
  // JSON over fetch.
  needsBrowser: false,
};

export const metaInformation = {
  countries: ['de'],
  name: 'STADT UND LAND',
  baseUrl: BASE_URL,
  id: 'stadtUndLand',
};

/**
 * Build a run-scoped provider configuration.
 *
 * @param {{url: string, enabled?: boolean}} sourceConfig The job's entry for this provider.
 * @param {string[]} [blacklist] Terms to filter listings out by.
 * @returns {ProviderConfig}
 */
export const createConfig = (sourceConfig, blacklist = []) => ({
  ...config,
  enabled: sourceConfig.enabled,
  url: sourceConfig.url,
  filter: (listing) => applyBlacklist(listing, blacklist ?? []),
});

export { config };
