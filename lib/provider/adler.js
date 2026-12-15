/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Adler Group (adler-group.com), one of Berlin's large private landlords, rents its flats out
 * through its own search rather than the portals.
 *
 * The search is a server-rendered TYPO3 page with every offer at once, so there is no paging and
 * no sorting, and nothing needs a browser. The site serves no robots.txt. Each card already shows
 * the Warmmiete, living space, rooms and address; the exposé adds the full headline (the card cuts
 * it at "..."), the Kaltmiete, the floor and the move-in date.
 *
 *   https://www.adler-group.com/suche/wohnung
 *
 * An exposé is addressed by query parameters (`tx_adlereverreal_show[listing]=<id>` plus a TYPO3
 * `cHash`), so the link is kept exactly as the search page spells it.
 */

import * as cheerio from 'cheerio';
import { buildHash, isOneOf } from '../utils.js';
import { extractNumber } from '../utils/extract-number.js';
import logger from '../services/logger.js';
/** @import { ParsedListing } from '../types/listing.js' */
/** @import { ProviderConfig } from '../types/providerConfig.js' */

const BASE_URL = 'https://www.adler-group.com/';
const LISTING_PARAM = 'tx_adlereverreal_show[listing]';
const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'de-DE,de;q=0.9',
};

const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * The first number in a text such as "<129,54 qm", "2.283€" or "4 Zimmer".
 *
 * @param {string|null|undefined} text
 * @returns {number|null}
 */
export function firstNumber(text) {
  const match = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/.exec(text ?? '');
  return match ? extractNumber(match[0]) : null;
}

/**
 * Read every offer card of the search page.
 *
 * A card is a headline plus a three-row table: street | living space, postcode and city | rooms,
 * map link | Warmmiete.
 *
 * Exported for the tests, which feed it the recorded page.
 *
 * @param {string} html
 * @returns {{id: string, link: string, title: string, street: string, city: string, size: string,
 *   rooms: string, price: string, image: string|null}[]}
 */
export function parseSearchPage(html) {
  const $ = cheerio.load(html);
  const seen = new Set();
  const rows = [];
  $('.single-object').each((_, element) => {
    const card = $(element);
    const href = card.find('a[href*="expose"]').first().attr('href');
    if (!href) return;
    const link = new URL(href, BASE_URL).href;
    const id = new URL(link).searchParams.get(LISTING_PARAM);
    if (!id || seen.has(id)) return;
    seen.add(id);

    const cells = card
      .find('table tr')
      .toArray()
      .map((tr) =>
        $(tr)
          .children('td')
          .toArray()
          .map((td) => clean($(td).text())),
      );
    const image = card.find('img').first();
    const imageSrc = image.attr('data-src') || image.attr('src');

    rows.push({
      id,
      link,
      title: clean(card.find('.object-headline h3').text()).replace(/\s*\.{3}$/, ''),
      street: cells[0]?.[0] ?? '',
      size: cells[0]?.[1] ?? '',
      city: cells[1]?.[0] ?? '',
      rooms: cells[1]?.[1] ?? '',
      price: clean(card.find('table b').last().text()),
      image: imageSrc && !imageSrc.startsWith('data:') ? new URL(imageSrc, BASE_URL).href : null,
    });
  });
  return rows;
}

/**
 * @param {string} url
 * @returns {Promise<string|null>} The page, or null when it could not be read.
 */
async function fetchPage(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: HEADERS });
    if (!response.ok) {
      logger.warn(`adler: ${url} answered ${response.status}`);
      return null;
    }
    return await response.text();
  } catch (error) {
    logger.warn(`adler: request failed: ${error.message}`);
    return null;
  }
}

/**
 * @param {string} url The job's search URL.
 * @returns {Promise<Object[]>}
 */
async function getListings(url) {
  const html = await fetchPage(url);
  return html == null ? [] : parseSearchPage(html);
}

/**
 * @param {any} o A card from {@link parseSearchPage}.
 * @returns {ParsedListing}
 */
function normalize(o) {
  return {
    // Adler's listing number: a new cHash or a changed rent is still the same flat.
    id: buildHash('adler', o.id),
    link: o.link,
    title: o.title || 'Wohnung',
    price: firstNumber(o.price),
    chargesIncluded: true,
    size: firstNumber(o.size),
    rooms: firstNumber(o.rooms),
    address: [o.street, o.city].filter(Boolean).join(', ') || null,
    image: o.image,
    description: o.title,
  };
}

/**
 * The exposé's spec tables (`td.expose-spec-key` → next cell) and its full headline.
 *
 * Exported for the tests.
 *
 * @param {string} html
 * @returns {{title: string, specs: Record<string, string>, text: string}}
 */
export function parseExpose(html) {
  const $ = cheerio.load(html);
  /** @type {Record<string, string>} */
  const specs = {};
  $('td.expose-spec-key').each((_, td) => {
    const key = clean($(td).text());
    if (key && !(key in specs)) specs[key] = clean($(td).next('td').text());
  });
  return { title: clean($('h1').first().text()), specs, text: clean($('main').text() || $('body').text()) };
}

/**
 * Add the full headline, Kaltmiete, floor and move-in date from the exposé.
 *
 * @param {ParsedListing} listing
 * @returns {Promise<ParsedListing>}
 */
async function fetchDetails(listing) {
  const html = await fetchPage(listing.link);
  if (html == null) return listing;
  const { title, specs } = parseExpose(html);
  const warm = firstNumber(specs['Warmmiete']);
  const cold = firstNumber(specs['Kaltmiete']);
  const price = warm ?? listing.price;
  const extras = [
    cold != null ? `Kaltmiete ${cold} €` : null,
    specs['Nebenkosten'] ? `Nebenkosten ${specs['Nebenkosten']}` : null,
    specs['Heizkosten'] ? `Heizkosten ${specs['Heizkosten']}` : null,
    specs['Kaution'] ? `Kaution ${specs['Kaution']}` : null,
    specs['Stockwerk'] ? `Etage: ${specs['Stockwerk']}` : null,
    specs['Verfügbar ab'] ? `Verfügbar ab ${specs['Verfügbar ab']}` : null,
  ].filter(Boolean);
  const headline = title || listing.title;
  return {
    ...listing,
    title: headline,
    price,
    chargesIncluded: true,
    ...(cold != null && price != null && price >= cold ? { charges: price - cold } : {}),
    size: listing.size ?? firstNumber(specs['Wohnfläche']),
    rooms: listing.rooms ?? firstNumber(specs['Anzahl Zimmer']),
    description: [headline, ...extras].join(' · '),
  };
}

/**
 * An exposé that is gone no longer carries the spec table.
 *
 * @param {string} link
 * @returns {Promise<number>} 1 online, 0 gone, -1 unknown.
 */
async function activityProbe(link) {
  try {
    const response = await fetch(link, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: HEADERS });
    if (response.status === 404 || response.status === 410) return 0;
    if (!response.ok) return -1;
    return /expose-spec-key/.test(await response.text()) ? 1 : 0;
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
  // One page with every offer; the search has no date order.
  sortByDateParam: null,
  priceRangeParams: null,
  getListings,
  fetchDetails,
  activityProbe,
  normalize,
  // Plain server-rendered HTML over fetch.
  needsBrowser: false,
};

export const metaInformation = {
  countries: ['de'],
  name: 'Adler Group',
  baseUrl: BASE_URL,
  id: 'adler',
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
