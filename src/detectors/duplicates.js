'use strict';
/**
 * D4 — Duplicate Knowledge Clusters. Spec §D4. PURE.
 *
 * 1. TF vectors over title + headings + first 400 content tokens (stopword-filtered, stemmed).
 * 2. Candidates: cosine ≥ 0.42 OR normalised-title equality OR same canonical slug.
 * 3. Optional model judge (redundant | complementary | distinct) — complementary suppresses.
 * 4. Union-find clustering over confirmed pairs; clusters ≥ 2 → one finding.
 * 5. Canonical = highest inbound links; tie → most recently edited.
 */

const { tfVector, cosine, normalise, slug } = require('../domain/text');
const { buildEvidence, feature, quoteBlock } = require('./evidence');

const COSINE_THRESHOLD = 0.42;

/** Union-Find over integer ids. */
function makeUnionFind(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  return { find, union };
}

/**
 * @param {Object} input
 * @param {Array<Object>} input.pages {pageId, title, text, headings[], lastModified, url, spaceId, labels[], inboundLinks}
 * @param {Function} [input.judge] async optional (pair) => {verdict: 'redundant'|'complementary'|'distinct', confidence}
 */
function detectDuplicates({ pages, judge }) {
  // vectors once
  const vecs = (pages || []).map((p) => ({
    page: p,
    vec: tfVector(`${p.title} ${(p.headings || []).join(' ')} ${p.text || ''}`),
    normTitle: normalise(p.title),
    slugKey: slug(p.title),
  }));

  const pairs = [];
  for (let i = 0; i < vecs.length; i++) {
    for (let j = i + 1; j < vecs.length; j++) {
      const a = vecs[i];
      const b = vecs[j];
      const cos = cosine(a.vec, b.vec);
      const sameTitle = a.normTitle === b.normTitle && a.normTitle.length > 0;
      const sameSlug = a.slugKey === b.slugKey && a.slugKey.length > 0;
      if (cos >= COSINE_THRESHOLD || sameTitle || sameSlug) {
        pairs.push({ i, j, cos, sameTitle, sameSlug });
      }
    }
  }

  async function run() {
    let judged = 0;
    const confirmed = [];
    for (const pair of pairs) {
      if (judge) {
        judged += 1;
        const verdict = await judge(vecs[pair.i].page, vecs[pair.j].page, pair);
        if (!verdict || verdict.verdict !== 'redundant' || verdict.confidence < 0.8) continue;
        pair.judged = true;
        pair.confidence = verdict.confidence;
      } else {
        // Deterministic mode: high-cosine pairs only (title equality alone is weak evidence).
        if (pair.cos < COSINE_THRESHOLD) continue;
        pair.confidence = Math.min(0.99, pair.cos);
      }
      confirmed.push(pair);
    }

    // union-find clusters
    const { find, union } = makeUnionFind(vecs.length);
    for (const p of confirmed) union(p.i, p.j);
    const clusters = new Map();
    for (let k = 0; k < vecs.length; k++) {
      const root = find(k);
      if (!clusters.has(root)) clusters.set(root, []);
      clusters.get(root).push(k);
    }

    const findings = [];
    for (const members of clusters.values()) {
      if (members.length < 2) continue;
      const pagesIn = members.map((k) => vecs[k].page);
      const canonical = [...pagesIn].sort((x, y) =>
        (Number(y.inboundLinks) || 0) - (Number(x.inboundLinks) || 0) ||
        (new Date(y.lastModified) - new Date(x.lastModified)),
      )[0];
      const others = pagesIn.filter((p) => p.pageId !== canonical.pageId);
      const bestPair = confirmed
        .filter((p) => members.includes(p.i) && members.includes(p.j))
        .sort((x, y) => y.cos - x.cos)[0];

      const evidence = buildEvidence({
        summary: `${pagesIn.length} pages compete as source of truth: "${canonical.title}" (canonical) vs ${others.map((o) => `"${o.title}"`).join(', ')}.`,
        explanation: 'Content substantially overlaps on the same topic; competing sources of truth. Keep the canonical page and redirect/summarise the others.',
        quotes: [
          quoteBlock({
            quote: (canonical.text || '').slice(0, 200),
            sourceKind: 'page',
            sourceRef: canonical.pageId,
            sourceTitle: canonical.title,
            sourceUrl: canonical.url,
            ts: canonical.lastModified,
            section: 'canonical excerpt',
          }),
          ...others.map((o) => quoteBlock({
            quote: (o.text || '').slice(0, 200),
            sourceKind: 'page',
            sourceRef: o.pageId,
            sourceTitle: o.title,
            sourceUrl: o.url,
            ts: o.lastModified,
            section: 'duplicate excerpt',
          })),
        ],
        links: pagesIn.filter((p) => p.url).map((p) => ({ label: `Page ${p.title}`, url: p.url })),
        features: {
          cosine: feature('cosine', Number(bestPair.cos.toFixed(3)), null, `candidate threshold ${COSINE_THRESHOLD}`),
          cluster_size: feature('cluster_size', pagesIn.length, null, 'union-find over confirmed pairs'),
          canonical_basis: feature('canonical_basis', canonical.inboundLinks || 0, null, 'highest inbound links; tie → most recent'),
        },
        extra: {
          detector: 'duplicate',
          judged: Boolean(judge && bestPair.judged),
          canonical: { ref: String(canonical.pageId), title: canonical.title },
          members: pagesIn.map((p) => ({ ref: String(p.pageId), title: p.title, inboundLinks: p.inboundLinks || 0 })),
        },
      });

      findings.push({
        type: 'duplicate',
        severity: 'S3',
        score: Number(bestPair.cos.toFixed(3)),
        scope: { scope_type: 'space', scope_id: canonical.spaceId || canonical.spaceKey || '' },
        subject: { kind: 'cluster', ref: pagesIn.map((p) => p.pageId).sort().join('|'), title: canonical.title },
        anchor: canonical.pageId,
        evidence,
        repair_hint: 'merge_plan',
      });
    }
    return { findings, judged };
  }

  return { findingsPromise: run(), pairs, threshold: COSINE_THRESHOLD };
}

module.exports = { detectDuplicates, COSINE_THRESHOLD, makeUnionFind };
