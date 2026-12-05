'use strict';
/**
 * D2 — Contradiction Pairs (two sources, incompatible truths). Spec §D2. PURE core.
 *
 * Pipeline: claims → quote validation → candidate pairs (blocking) → judging
 * (optional model; deterministic heuristics by default) → gate → precedence → finding.
 *
 * Model note (FLOW D5): if `judge` is not provided, a deterministic value-conflict
 * judge is used (`judged: false` on findings). If `judge` is provided it must return
 * {verdict, confidence, reason, disagreeing_span_a, disagreeing_span_b}; the gate
 * requires verdict=contradicts, confidence ≥ 0.75, and spans that match the sources.
 */

const { normalise, quoteMatches, jaccard, sentences, contentTerms } = require('../domain/text');
const { buildEvidence, feature, quoteBlock } = require('./evidence');

const MAX_CLAIMS_PER_DOC = 25;
const MAX_PAIRS_PER_RUN = 200;
const MODEL_CONFIDENCE_GATE = 0.75;
const HEURISTIC_CONFIDENCE_GATE = 0.70;

const NEGATION_TOKENS = /\b(never|don'?t|do not|does not|doesn'?t|must not|cannot|can'?t|won'?t|shouldn'?t|not allowed|forbidden|prohibited|no longer|no)\b/i;
const PAST_MARKERS = /\b(used to|previously|formerly|in the past|at the time|historically)\b/i;
const DECISION_LEXICON = /\b(deplo\w*|releas\w*|ship\w*|window|deadline|sla|migrat\w*|rollback\w*|approv\w*|decid\w*|decision|agre\w*|polic\w*|requir\w*|mandatory|allowed|prohibit\w*|process|we will|plan)\b/i;

const VALUE_CLASSES = [
  { name: 'weekday', re: /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|weekday)(s)?\b/i },
  { name: 'time', re: /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b/i },
  { name: 'date', re: /\b\d{4}-\d{2}-\d{2}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i },
  { name: 'number', re: /\b\d+(?:\.\d+)?\b/ },
];

/** Extract ALL value classes present (e.g. {weekday: 'friday', time: '17:00'}). */
function valueMapOf(text) {
  const map = {};
  for (const { name, re } of VALUE_CLASSES) {
    const m = text.match(re);
    if (m) map[name] = m[0].toLowerCase();
  }
  return map;
}

function polarityOf(sentence) {
  return NEGATION_TOKENS.test(sentence) ? 'negative' : 'positive';
}

function isPastTense(sentence) {
  return PAST_MARKERS.test(sentence);
}

/** Deterministic claim extraction (no model). Returns pseudo-claims from decision-ish sentences. */
function extractHeuristicClaims(text) {
  const claims = [];
  for (const s of sentences(text)) {
    if (s.split(/\s+/).length < 4) continue;
    const terms = contentTerms(s);
    if (terms.length < 2) continue;
    const vm = valueMapOf(s);
    // Claim-worthy: decision/policy lexicon, negation ("X must not happen"), schedule
    // statements (weekday/time), or a concrete number with enough context.
    const claimWorthy = DECISION_LEXICON.test(s) ||
      NEGATION_TOKENS.test(s) ||
      vm.weekday || vm.time ||
      (vm.number && terms.length >= 5);
    if (!claimWorthy) continue;
    const firstClass = Object.keys(vm)[0] || null;
    claims.push({
      id: `h${claims.length + 1}`,
      subject: terms.slice(0, 6).join(' '),
      predicate: 'assert',
      value: firstClass ? vm[firstClass] : null,
      value_class: firstClass,
      value_map: vm,
      polarity: polarityOf(s),
      temporal_scope: isPastTense(s) ? 'past' : 'current',
      quote: s,
    });
    if (claims.length >= MAX_CLAIMS_PER_DOC) break;
  }
  return claims;
}

/**
 * Deterministic conflict test + verdict between two claims.
 * Fires when: shared content terms ≥ 2 AND (opposite polarity with same-class value conflict
 * OR same polarity but same-class values differ). Temporal mismatch suppresses.
 */
function heuristicJudge(a, b, aText, bText, aCritical, bCritical) {
  const termsA = new Set(contentTerms(a.quote));
  const termsB = new Set(contentTerms(b.quote));
  let shared = 0;
  for (const t of termsA) if (termsB.has(t)) shared += 1;
  if (shared < 2) return null;

  const mixedTemporal = a.temporal_scope !== b.temporal_scope;
  if (mixedTemporal) return null; // neutrality rule (spec step 6)

  const oppositePolarity = a.polarity !== b.polarity;
  // multi-class comparison (a claim can carry weekday AND time AND number)
  const aMap = a.value_map || (a.value ? { [a.value_class]: a.value } : {});
  const bMap = b.value_map || (b.value ? { [b.value_class]: b.value } : {});
  let sameClassConflict = false;
  let sameClassSameValue = false;
  for (const cls of Object.keys(aMap)) {
    if (!(cls in bMap)) continue;
    if (aMap[cls] !== bMap[cls]) sameClassConflict = true;
    else sameClassSameValue = true;
  }

  let confidence = 0.60;
  if (sameClassConflict || sameClassSameValue) confidence += 0.10;
  if (shared >= 4) confidence += 0.10; // strong lexical overlap
  if (oppositePolarity) confidence += 0.05;
  if (aCritical && bCritical) confidence += 0.05;
  confidence = Math.min(0.75, confidence);

  // Fires on: opposite polarity with a same-class conflict/direct negation or solid overlap;
  // OR same polarity but same-class values differ, with enough shared context (≥4 terms)
  // to make it the same claim (deploy Friday vs deploy Monday; SLA 4h vs 2h).
  const firesSamePolarity = sameClassConflict && !oppositePolarity && shared >= 4;
  const fires = (oppositePolarity && (sameClassConflict || sameClassSameValue || shared >= 3)) ||
    firesSamePolarity;
  if (!fires) return null;
  if (confidence < HEURISTIC_CONFIDENCE_GATE) return null;

  return {
    verdict: 'contradicts',
    confidence: Number(confidence.toFixed(2)),
    reason: `Deterministic value conflict: polarity ${a.polarity} vs ${b.polarity}, shared terms ${shared}${sameClassConflict ? `, ${a.value_class} "${a.value}" vs "${b.value}"` : ''}.`,
    disagreeing_span_a: a.value || a.quote.slice(0, 80),
    disagreeing_span_b: b.value || b.quote.slice(0, 80),
  };
}

/** True when two claims carry the same value class with DIFFERENT values (e.g. numbers 4 vs 2). */
function sameClassValueConflict(ca, cb) {
  const aMap = ca.value_map || (ca.value ? { [ca.value_class]: ca.value } : {});
  const bMap = cb.value_map || (cb.value ? { [cb.value_class]: cb.value } : {});
  for (const cls of Object.keys(aMap)) {
    if (cls in bMap && aMap[cls] !== bMap[cls]) return true;
  }
  return false;
}

/** Supersede-relation suppression: does either source already point at the other as replaced? */
function supersedeLink(aText, bTitle) {
  if (!bTitle) return false;
  const t = normalise(aText);
  const title = normalise(bTitle);
  if (!title) return false;
  return /\b(supersede[sd]?|replaces?|replaced by|deprecated|moved to|updated by|see instead|merged into)\b/.test(t) &&
    t.includes(title.slice(0, Math.min(24, title.length)));
}

function authorityRank(src) {
  const labels = (src.labels || []).map((l) => String(l).toLowerCase());
  let rank = 0;
  if (src.accepted) rank += 2; // explicit decision/ADR marked Accepted
  else if (labels.some((l) => ['adr', 'decision', 'architecture'].includes(l))) rank += 1;
  return rank;
}

/**
 * @param {Object} input
 * @param {string} input.now
 * @param {Array<Object>} input.sources {source_kind, source_ref, title, text, url, ts, labels[], inboundLinks, accepted, author}
 * @param {Function} [input.extractClaims] async (source) => claims[] — LLM mode; heuristic when absent
 * @param {Function} [input.judge] async (claimA, claimB, srcA, srcB) => {verdict, confidence, reason, disagreeing_span_a, disagreeing_span_b}
 */
async function detectContradictions({ now, sources, extractClaims, judge, maxPairs = MAX_PAIRS_PER_RUN }) {
  // 1. claims per source (validated quotes)
  const docClaims = [];
  for (const src of sources || []) {
    const text = src.text || '';
    if (text.trim().length < 30) continue;
    let claims = [];
    try {
      claims = extractClaims ? await extractClaims(src) : extractHeuristicClaims(text);
    } catch (e) {
      claims = extractHeuristicClaims(text); // model failure → deterministic fallback
    }
    claims = claims
      .filter((c) => c.quote && quoteMatches(text, c.quote))
      .slice(0, MAX_CLAIMS_PER_DOC)
      .map((c) => ({ ...c, src }));
    if (claims.length) docClaims.push({ src, claims });
  }

  // 2. candidate pairs (blocking on shared content terms + Jaccard rule)
  const candidates = [];
  for (let i = 0; i < docClaims.length; i++) {
    for (let j = i + 1; j < docClaims.length; j++) {
      const A = docClaims[i];
      const B = docClaims[j];
      for (const ca of A.claims) {
        for (const cb of B.claims) {
          if (candidates.length >= maxPairs) break;
          const overlap = jaccard(ca.quote, cb.quote);
          const sharedKey = [...new Set(contentTerms(ca.quote))].filter((t) => contentTerms(cb.quote).includes(t));
          const blocking = sharedKey.length >= 2 || overlap >= 0.55;
          if (!blocking) continue;
          // Same polarity + near-identical text = duplicate copy, not a conflict — UNLESS a
          // value class actually differs (SLA 4h vs 2h differ by digits only).
          const valueConflict = sameClassValueConflict(ca, cb);
          if (overlap >= 0.55 && ca.polarity === cb.polarity && !valueConflict) continue;
          candidates.push({ a: ca, b: cb, overlap, shared: sharedKey });
        }
      }
    }
  }

  // 3. judge + gate
  const findings = [];
  let judgedCount = 0;
  const seen = new Set();
  for (const cand of candidates) {
    const { a, b } = cand;
    // supersede relation check
    if (supersedeLink(a.src.text, b.src.title) || supersedeLink(b.src.text, a.src.title)) continue;
    if (a.temporal_scope !== b.temporal_scope) continue;

    let verdict = null;
    let judged = false;
    if (judge) {
      judgedCount += 1;
      judged = true;
      try {
        verdict = await judge(a, b, a.src, b.src);
      } catch (e) {
        verdict = null;
      }
      if (!verdict) {
        // Model failure → graceful degradation to the deterministic judge (spec R6:
        // "finding still ships with the deterministic evidence only").
        judged = false;
        verdict = heuristicJudge(a, b, a.src.text, b.src.text,
          authorityRank(a.src) > 0, authorityRank(b.src) > 0);
      }
      if (!verdict) continue;
      if (verdict.verdict !== 'contradicts') continue;
      if (verdict.confidence < MODEL_CONFIDENCE_GATE) continue;
      // Span gate applies to MODEL output only (hallucination control, spec D2 step 5);
      // the heuristic judge's spans are extracted values, not quotes.
      if (judged) {
        const spanOk =
          quoteMatches(a.src.text, verdict.disagreeing_span_a || a.quote) &&
          quoteMatches(b.src.text, verdict.disagreeing_span_b || b.quote);
        if (!spanOk) continue;
      }
    } else {
      verdict = heuristicJudge(a, b, a.src.text, b.src.text,
        authorityRank(a.src) > 0, authorityRank(b.src) > 0);
      if (!verdict) continue;
    }

    // 4. precedence resolution (deterministic rules, no model)
    const ra = authorityRank(a.src);
    const rb = authorityRank(b.src);
    let winner = 'a';
    if (ra !== rb) winner = ra > rb ? 'a' : 'b';
    else {
      const ta = new Date(a.src.ts || 0).getTime();
      const tb = new Date(b.src.ts || 0).getTime();
      winner = ta >= tb ? 'a' : 'b';
    }
    const winnerSrc = winner === 'a' ? a.src : b.src;
    const loserSrc = winner === 'a' ? b.src : a.src;

    const key = [a.quote, b.quote].map((q) => normalise(q).slice(0, 120)).sort().join('::');
    if (seen.has(key)) continue; // dedupe across runs (same pair, same quotes)
    seen.add(key);

    const winningClaim = winner === 'a' ? a : b;
    const losingClaim = winner === 'a' ? b : a;

    const evidence = buildEvidence({
      summary: `"${a.src.title}" and "${b.src.title}" assert incompatible facts${a.value ? ` (${a.value_class || 'value'}: ${a.value} vs ${b.value})` : ''}.`,
      explanation: `${judged ? 'Model-judged contradiction' : 'Deterministic value conflict'}: ${verdict.reason} Neither source is marked superseded. Precedence: ${winnerSrc.title} wins${ra !== rb ? ' (higher authority: explicit decision)' : ' (newer version)'}.`,
      quotes: [
        quoteBlock({
          quote: a.quote,
          sourceKind: a.src.source_kind,
          sourceRef: a.src.source_ref,
          sourceTitle: a.src.title,
          sourceUrl: a.src.url,
          author: a.src.author,
          ts: a.src.ts,
          section: a.section,
        }),
        quoteBlock({
          quote: b.quote,
          sourceKind: b.src.source_kind,
          sourceRef: b.src.source_ref,
          sourceTitle: b.src.title,
          sourceUrl: b.src.url,
          author: b.src.author,
          ts: b.src.ts,
          section: b.section,
        }),
      ],
      links: [
        ...(a.src.url ? [{ label: `Source A: ${a.src.title}`, url: a.src.url }] : []),
        ...(b.src.url ? [{ label: `Source B: ${b.src.title}`, url: b.src.url }] : []),
      ],
      features: {
        confidence: feature('confidence', verdict.confidence, null, judged ? `model gate ≥ ${MODEL_CONFIDENCE_GATE}` : `heuristic gate ≥ ${HEURISTIC_CONFIDENCE_GATE}`),
        overlap: feature('quote_overlap', Number(cand.overlap.toFixed(2)), null, 'Jaccard on content terms'),
        precedence: feature('precedence', winnerSrc.title, null, `winner authority rank ${winner === 'a' ? ra : rb} vs ${winner === 'a' ? rb : ra}`),
      },
      extra: {
        detector: 'contradiction',
        judged,
        verdict: 'contradicts',
        precedence: {
          winner: { ref: winnerSrc.source_ref, title: winnerSrc.title, rank: winner === 'a' ? ra : rb, ts: winnerSrc.ts },
          loser: { ref: loserSrc.source_ref, title: loserSrc.title, rank: winner === 'a' ? rb : ra, ts: loserSrc.ts },
        },
        spans: { a: verdict.disagreeing_span_a, b: verdict.disagreeing_span_b },
        winning_source_ref: winnerSrc.source_ref,
        losing_source_ref: loserSrc.source_ref,
        winning_quote: winningClaim.quote,
        losing_quote: losingClaim.quote,
      },
    });

    findings.push({
      type: 'contradiction',
      severity: 'S1', // contradiction on decision/runbook-critical corpus is S1 by default (spec F3)
      score: verdict.confidence,
      scope: { scope_type: a.src.scope_type || 'space', scope_id: a.src.scope_id || '' },
      subject: { kind: 'pair', ref: [a.src.source_ref, b.src.source_ref].sort().join('|'), title: `${a.src.title} ↔ ${b.src.title}` },
      anchor: key.slice(0, 64),
      evidence,
      repair_hint: 'supersede_note',
    });
  }

  return { findings, judgedCount, candidates: candidates.length };
}

module.exports = {
  detectContradictions,
  extractHeuristicClaims,
  heuristicJudge,
  supersedeLink,
  authorityRank,
  MAX_CLAIMS_PER_DOC,
  MAX_PAIRS_PER_RUN,
  MODEL_CONFIDENCE_GATE,
  HEURISTIC_CONFIDENCE_GATE,
};
