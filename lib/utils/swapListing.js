/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Swap apartments (Tauschwohnungen) are not for rent: the tenant only hands the flat over in
 * exchange for yours. They show up on every portal that lets private people post (WG-Gesucht,
 * Kleinanzeigen, ...) and are dropped from every job, by the pipeline, for every provider.
 *
 * The phrases are the ones swap adverts use to say what they are. Kept deliberately narrow, so an
 * ordinary rental is never dropped for a stray word: `Austausch` ("Fenster wurden ausgetauscht")
 * is not a whole word `tausch`, and `Kein Tausch` (Kleinanzeigen's label for an ordinary rental)
 * matches none of them.
 */
const SWAP_PATTERNS = [
  // Wohnungstausch, Wohnungtausch, Tauschwohnung, Ringtausch, Tauschpartner
  /\b(?:wohnungs?tausch|tauschwohnung(?:en)?|ringtausch|tauschpartner(?:in)?)\b/i,
  // nur Tausch, nur im Tausch, nur gegen Tausch, im Tausch, zum Tausch, als Tausch
  /\b(?:nur\s+(?:im\s+|zum\s+|gegen\s+|als\s+)?|im\s+|zum\s+|als\s+)tausch\b/i,
  // Tausch gegen ..., Tausch mit ..., Tausch möglich/gesucht/erwünscht, suche/biete Tausch
  /\btausch\s+(?:gegen|mit|m[öo]glich|gesucht|erw[üu]nscht|bevorzugt)\b/i,
  /\b(?:suche|biete|bieten|suchen)\s+(?:einen\s+)?tausch\b/i,
  // A headline that opens with the word: "Tausch: 3 Zimmer in Pankow", "[Tausch] ..."
  /^\s*[[(]?\s*tausch\b/i,
  // English adverts: "apartment swap", "swap only", "looking to swap"
  /\b(?:flat|apartment|home|house)\s+swap\b|\bswap\s+(?:only|for|my|our|apartment|flat)\b|\bto\s+swap\b/i,
];

/** Kleinanzeigen's `Tauschangebot` attribute value for an advert that only offers a swap. */
const SWAP_ONLY_ATTRIBUTE = 'Nur Tausch';

/**
 * Does the text read like a swap advert?
 *
 * @param {string|null|undefined} text Headline or description.
 * @returns {boolean}
 */
export function mentionsSwap(text) {
  if (!text) return false;
  return SWAP_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Is this listing a swap apartment (Tauschwohnung) rather than a flat for rent?
 *
 * Reads the headline, the description and, where a provider exposes it, the portal's own swap
 * attribute (`swapOffer`, Kleinanzeigen).
 *
 * @param {{title?: string|null, description?: string|null, swapOffer?: string|null}} listing
 * @returns {boolean}
 */
export function isSwapListing(listing) {
  if (listing == null) return false;
  if (listing.swapOffer === SWAP_ONLY_ATTRIBUTE) return true;
  return mentionsSwap(listing.title) || mentionsSwap(listing.description);
}
