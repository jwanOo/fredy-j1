/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Living in Berlin (livinginberlin.de), a Berlin estate agency (my pink Immobilien GmbH) that lists
 * its rentals itself, often before or instead of the big portals.
 *
 * The rental overview is plain server-rendered HTML with every offer on one page, so there is no
 * paging and no sorting, and nothing needs a browser. Its robots.txt allows every path. The page
 * mixes flats with offices, shops, halls and parking spaces; those are dropped here, by headline.
 *
 * The overview shows the Kaltmiete; the detail page adds the Gesamtmiete, which `fetchDetails`
 * writes into `price` (with `chargesIncluded`), plus the address, the floor and the move-in date.
 *
 *   https://www.livinginberlin.de/angebote/mieten
 */

import * as cheerio from 'cheerio';
import { buildHash, isOneOf } from '../utils.js';
import { extractNumber } from '../utils/extract-number.js';
import logger from '../services/logger.js';
/** @import { ParsedListing } from '../types/listing.js' */
/** @import { ProviderConfig } from '../types/providerConfig.js' */

const BASE_URL = 'https://www.livinginberlin.de/';
const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'de-DE,de;q=0.9',
};

/**
 * Headlines of offers that are no flat. No leading word boundary, so compounds such as
 * "Einzelbüro", "Lagerhalle" or "Tiefgaragenstellplätze" match as well.
 */
const NON_RESIDENTIAL =
  /(büro|gewerbe|ladenlokal|ladengeschäft|lager|halle\b|stellpl[aä]tz|garage|praxis|showroom|kanzlei|veranstaltungsfl[aä]che|logistik|unternehmensstandort)/i;

const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * The first number in a text such as "121,42 m²", "1.499,00 €" or "Zimmer: 3".
 *
 * @param {string|null|undefined} text
 * @returns {number|null}
 */
export function firstNumber(text) {
  const match = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/.exec(text ?? '');
  return match ? extractNumber(match[0]) : null;
}

/**
 * "15.01.2027" as an ISO date, null for "sofort", "nach Vereinbarung" and the like.
 *
 * @param {string|null|undefined} text
 * @returns {string|null}
 */
export function germanDateToIso(text) {
  const match = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(text ?? '');
  return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : null;
}

/**
 * Read every offer card of the overview, flats and commercial units alike.
 *
 * Exported for the tests, which feed it the recorded page.
 *
 * @param {string} html
 * @returns {{id: string, link: string, location: string, title: string, rooms: string, size: string,
 *   price: string, image: string|null}[]}
 */
export function parseOverview(html) {
  const $ = cheerio.load(html);
  const seen = new Set();
  const rows = [];
  $('.uk-card').each((_, element) => {
    const card = $(element);
    const body = card.find('.uk-card-body');
    const href = card.find('a[href*="angebot/mieten/"]').first().attr('href');
    if (!href || body.length === 0) return;
    const link = new URL(href, BASE_URL).href;
    const id = /\/(\d+)\/?$/.exec(new URL(link).pathname)?.[1];
    if (!id || seen.has(id)) return;
    seen.add(id);

    // Each figure is `<span class="uk-text-muted">Zimmer:</span> 3<br>`: the value is the text node after the label.
    const figures = {};
    body.find('span.uk-text-muted').each((__, span) => {
      const next = span.nextSibling;
      figures[clean($(span).text()).replace(/:$/, '')] = next?.type === 'text' ? clean(next.data) : '';
    });
    const image = card.find('img').first();
    const imageSrc = image.attr('data-src') || image.attr('src');

    rows.push({
      id,
      link,
      location: clean(body.find('.uk-card-title').text()),
      title: clean(body.find('p').first().text()),
      rooms: figures['Zimmer'] ?? '',
      size: figures['Wohnfläche'] ?? '',
      price: figures['Kaltmiete'] ?? '',
      image: imageSrc ? new URL(imageSrc, BASE_URL).href : null,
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
      logger.warn(`livingInBerlin: ${url} answered ${response.status}`);
      return null;
    }
    return await response.text();
  } catch (error) {
    logger.warn(`livingInBerlin: request failed: ${error.message}`);
    return null;
  }
}

/**
 * @param {string} url The job's search URL (the rental overview).
 * @returns {Promise<Object[]>} The flats of the overview; commercial units are left out.
 */
async function getListings(url) {
  const html = await fetchPage(url);
  if (html == null) return [];
  return parseOverview(html).filter((row) => !NON_RESIDENTIAL.test(row.title));
}

/**
 * @param {any} o A card from {@link parseOverview}.
 * @returns {ParsedListing}
 */
function normalize(o) {
  return {
    // The agency's object number: a corrected rent is the same advert, not a new one.
    id: buildHash('livingInBerlin', o.id),
    link: o.link,
    title: o.title || 'Wohnung',
    price: firstNumber(o.price),
    chargesIncluded: false,
    size: firstNumber(o.size),
    rooms: firstNumber(o.rooms),
    // "Berlin - Prenzlauer Berg" reads as "Prenzlauer Berg, Berlin" to the geocoder.
    address: o.location
      ? o.location
          .split(/\s+-\s+/)
          .reverse()
          .join(', ')
      : null,
    image: o.image,
    description: o.title,
  };
}

/**
 * The `<dl>` key/value pairs of a detail page ("Kaltmiete" → "650,00 €").
 *
 * Exported for the tests.
 *
 * @param {string} html
 * @returns {Record<string, string>}
 */
export function parseDetailFacts(html) {
  const $ = cheerio.load(html);
  /** @type {Record<string, string>} */
  const facts = {};
  $('dl dt').each((_, dt) => {
    const key = clean($(dt).text());
    const value = $(dt).next('dd');
    if (key && value.length > 0 && !(key in facts)) facts[key] = clean(value.text());
  });
  return facts;
}

/**
 * Add the Gesamtmiete, address, floor, move-in date and balcony from the detail page.
 *
 * @param {ParsedListing} listing
 * @returns {Promise<ParsedListing>}
 */
async function fetchDetails(listing) {
  const html = await fetchPage(listing.link);
  if (html == null) return listing;
  const facts = parseDetailFacts(html);
  const cold = firstNumber(facts['Kaltmiete']);
  const warm = firstNumber(facts['Gesamtmiete'] ?? facts['Warmmiete']);
  const moveIn = germanDateToIso(facts['Bezugsfrei']) ?? facts['Bezugsfrei'] ?? null;
  const extras = [
    facts['Balkon'] === 'ja' ? 'Balkon' : null,
    facts['Einbauküche'] === 'ja' ? 'Einbauküche' : null,
    facts['Lage'] ? `Etage: ${facts['Lage']}` : null,
    cold != null ? `Kaltmiete ${cold} €` : null,
    moveIn ? `Bezugsfrei: ${moveIn}` : null,
  ].filter(Boolean);
  const street = facts['Adresse'];
  return {
    ...listing,
    ...(warm != null
      ? { price: warm, chargesIncluded: true, ...(cold != null && warm >= cold ? { charges: warm - cold } : {}) }
      : {}),
    size: listing.size ?? firstNumber(facts['Wohnfläche']),
    rooms: listing.rooms ?? firstNumber(facts['Zimmer']),
    address:
      street && listing.address && !listing.address.includes(street)
        ? `${street}, ${listing.address}`
        : listing.address,
    description: [listing.title, ...extras].join(' · '),
  };
}

/**
 * The detail page of an offer that was taken down answers 404 (or sends back to the overview).
 *
 * @param {string} link
 * @returns {Promise<number>} 1 online, 0 gone, -1 unknown.
 */
async function activityProbe(link) {
  try {
    const response = await fetch(link, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: HEADERS });
    if (response.status === 404 || response.status === 410) return 0;
    if (!response.ok) return -1;
    return /Kaltmiete/.test(await response.text()) ? 1 : 0;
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
  // One page with every offer; the agency does not sort by date.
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
  name: 'Living in Berlin',
  baseUrl: BASE_URL,
  id: 'livingInBerlin',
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
