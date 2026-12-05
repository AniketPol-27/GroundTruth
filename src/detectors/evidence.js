'use strict';
/**
 * Evidence builders — the trust surface (spec F2, principle P1).
 * PURE. Every finding's `evidence` JSON is built here with schema version ev_v:1
 * (FLOW D4). Nothing else in the codebase invents evidence shapes.
 */

const EV_V = 1;

/**
 * @param {string} summary one-line human summary ("Runbook 'Deploy notes' is 94 days old with 12 linked issues resolved since")
 * @param {string} explanation why this is a defect (plain language, deterministic)
 * @param {Array<{quote: string, source_kind: string, source_ref: string, source_title?: string, source_url?: string, author?: string, ts?: string, section?: string}>} quotes
 * @param {Array<{label: string, url: string}>} links
 * @param {Object} features feature → value → contribution (score breakdown)
 * @param {Object} [extra] detector-specific payloads (e.g. contradiction spans)
 */
function buildEvidence({ summary, explanation, quotes = [], links = [], features = {}, extra = {} }) {
  return {
    ev_v: EV_V,
    summary,
    explanation,
    quotes,
    links,
    features,
    ...extra,
  };
}

/** Feature contribution entry for the score breakdown. */
function feature(name, value, contribution, detail) {
  return { name, value, contribution, detail };
}

/** Build a quote block from a page/issue-like source. */
function quoteBlock({ quote, sourceKind, sourceRef, sourceTitle, sourceUrl, author, ts, section }) {
  return {
    quote,
    source_kind: sourceKind,
    source_ref: sourceRef,
    source_title: sourceTitle || sourceRef,
    source_url: sourceUrl || null,
    author: author || null,
    ts: ts || null,
    section: section || null,
  };
}

module.exports = { EV_V, buildEvidence, feature, quoteBlock };
