'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  normalise, quoteMatches, jaccard, tfVector, cosine, slug, sentences, contentTerms,
} = require('../../src/domain/text');

test('normalise: case, punctuation, whitespace', () => {
  assert.strictEqual(normalise('  We deploy, on Fridays!  '), 'we deploy on fridays');
  assert.strictEqual(normalise('Don’t stop'), "don't stop"); // smart quote → apostrophe kept
});

test('quoteMatches: substring after normalisation', () => {
  const src = 'We deploy on Fridays at 17:00. No exceptions.';
  assert.ok(quoteMatches(src, 'We deploy on Fridays'));
  assert.ok(quoteMatches(src, 'we  deploy   on   fridays  AT 17:00'));
  assert.ok(!quoteMatches(src, 'We deploy on Mondays'));
  assert.ok(!quoteMatches(src, 'deploy')); // too short
});

test('jaccard: identical-ish vs disjoint', () => {
  const a = 'We deploy on Fridays at 17:00';
  const b = 'Deploys happen on Friday at 17:00';
  const c = 'Lunch menu includes salad and soup';
  assert.ok(jaccard(a, b) > 0.5);
  assert.ok(jaccard(a, c) === 0);
});

test('tfVector + cosine: identical docs = 1, disjoint = 0, related in between', () => {
  const v1 = tfVector('Authentication guide: set up SSO with SAML');
  const v2 = tfVector('Authentication guide: set up SSO with SAML');
  const v3 = tfVector('Office parking rules for visitors');
  const v4 = tfVector('How to set up authentication with SAML SSO');
  assert.ok(Math.abs(cosine(v1, v2) - 1) < 1e-9);
  assert.strictEqual(cosine(v1, v3), 0);
  const c = cosine(v1, v4);
  assert.ok(c > 0.3 && c < 1, `related docs cosine=${c}`);
});

test('slug strips dates/versions so variants collapse', () => {
  assert.strictEqual(slug('Auth Guide v2'), slug('Auth Guide'));
  assert.strictEqual(slug('Deploy Notes 2024-01-15'), slug('Deploy Notes'));
  assert.strictEqual(slug('Onboarding copy'), slug('Onboarding'));
});

test('sentences splits deterministically', () => {
  const s = sentences('We deploy on Fridays. No exceptions!\nAlso: backups run nightly');
  assert.strictEqual(s.length, 3);
});

test('contentTerms filters stopwords and numerals, applies light stemming', () => {
  const t = contentTerms('We deploy on the 5 Fridays at 17:00');
  assert.ok(t.includes('deploy'));
  assert.ok(t.includes('friday'));
  assert.ok(!t.includes('the'));
});
