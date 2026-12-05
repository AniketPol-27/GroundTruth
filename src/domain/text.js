'use strict';
/**
 * Text utilities: normalisation, quote validation, overlap, TF/cosine vectors.
 * PURE — no Forge imports.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'at', 'by', 'for',
  'with', 'about', 'into', 'to', 'from', 'in', 'on', 'of', 'is', 'are', 'was', 'were',
  'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'as', 'we', 'our',
  'you', 'your', 'they', 'their', 'he', 'she', 'his', 'her', 'not', 'no', 'do', 'does',
  'did', 'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might', 'must', 'have',
  'has', 'had', 'i', 'am', 's', 't', 'v', 'vs', 'per', 'via', 'use', 'used', 'using',
]);

/** Lowercase, strip punctuation/punctuation-likes (keep apostrophes), collapse whitespace. */
function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/[^a-z0-9\s:+'_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Quote validator (spec D2 step 1): quote must substring-match the source text
 * after normalisation (whitespace/case/punctuation-insensitive).
 */
function quoteMatches(sourceText, quote) {
  const q = normalise(quote);
  if (!q || q.length < 8) return false;
  const s = normalise(sourceText);
  return s.includes(q);
}

/** Content terms (stopword-filtered, stemmed) — used for overlap and blocking. */
function contentTerms(text) {
  return normalise(text)
    .split(' ')
    .filter((t) => t.length > 2 && !STOPWORDS.has(t) && !/^\d+$/.test(t))
    .map(stem);
}

/** Jaccard overlap on content terms (spec D2 candidate rule b). */
function jaccard(aText, bText) {
  const a = new Set(contentTerms(aText));
  const b = new Set(contentTerms(bText));
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

/** Simple suffix-stripping stemmer (optional per spec D4; cheap and deterministic). */
function stem(word) {
  return word.replace(/(ations|ation|ings|ing|ies|ises|ised|ize|ized|ers|er|ed|es|s)$/u, '');
}

/** TF vector over content terms (title + headings + first `limit` tokens). */
function tfVector(text, limit = 400) {
  const terms = contentTerms(text).slice(0, limit).map(stem);
  const v = new Map();
  for (const t of terms) v.set(t, (v.get(t) || 0) + 1);
  return v;
}

/** Cosine similarity between two TF vectors. */
function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [, x] of a) na += x * x;
  for (const [t, y] of b) {
    nb += y * y;
    const x = a.get(t);
    if (x) dot += x * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/** Canonical slug: strip dates/version markers/ids so v2/2024-01 variants collapse. */
function slug(title) {
  return normalise(title)
    .replace(/\b(19|20)\d{2}[-/.]?(0[1-9]|1[0-2])([-/.](0[1-9]|[12]\d|3[01]))?\b/g, ' ')
    .replace(/\b(v\d+|rev\d+|draft|final|copy|new|old|updated?)\b/g, ' ')
    .replace(/\b[a-z]{2,4}-\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split prose into sentences (deterministic, no deps). */
function sentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

module.exports = {
  STOPWORDS,
  normalise,
  quoteMatches,
  contentTerms,
  jaccard,
  stem,
  tfVector,
  cosine,
  slug,
  sentences,
};
