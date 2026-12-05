'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectDuplicates, COSINE_THRESHOLD, makeUnionFind } = require('../../src/detectors/duplicates');

const NOW = '2026-12-05T00:00:00Z';

function page(over = {}) {
  return {
    pageId: 'p1',
    title: 'Authentication Guide',
    text: 'How to set up single sign-on with SAML. Configure your identity provider, map user groups, and test the login flow end to end.',
    headings: ['Setup', 'SAML', 'Testing'],
    lastModified: NOW,
    url: 'https://example.atlassian.net/wiki/pages/p1',
    spaceId: 'ENG',
    labels: [],
    inboundLinks: 2,
    ...over,
  };
}

test('D4: union-find basics', () => {
  const uf = makeUnionFind(4);
  uf.union(0, 1);
  uf.union(2, 3);
  uf.union(1, 2);
  assert.strictEqual(uf.find(0), uf.find(3));
  assert.strictEqual(uf.find(0), 0);
});

test('D4: identical titles cluster (slug equality)', () => {
  const out = detectDuplicates({ pages: [page(), page({ pageId: 'p2', title: 'Authentication Guide v2', inboundLinks: 0 })] });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 1);
    assert.strictEqual(res.findings[0].evidence.canonical.ref, 'p1');
  });
});

test('D4: high cosine near-identical content clusters', () => {
  const out = detectDuplicates({
    pages: [
      page(),
      page({ pageId: 'p3', title: 'How to authenticate users', text: 'Set up single sign-on with SAML: configure the identity provider, map groups, test login.' }),
    ],
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 1);
    assert.ok(res.findings[0].score >= COSINE_THRESHOLD);
  });
});

test('D4: disjoint pages never cluster', () => {
  const out = detectDuplicates({
    pages: [
      page(),
      page({ pageId: 'p4', title: 'Office parking rules', text: 'Visitors may park in lot B between 9am and 5pm on weekdays only. Trucks must register at reception.' }),
    ],
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 0);
  });
});

test('D4: three-way cluster produces ONE finding with three members', () => {
  const body = 'How to set up single sign-on with SAML. Configure your identity provider, map user groups, and test the login flow end to end.';
  const out = detectDuplicates({
    pages: [page(), page({ pageId: 'p2', title: 'Authentication Guide v2', inboundLinks: 0 }), page({ pageId: 'p5', title: 'SSO Authentication Guide', text: body, inboundLinks: 0 })],
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 1);
    assert.strictEqual(res.findings[0].evidence.members.length, 3);
    assert.strictEqual(res.findings[0].type, 'duplicate');
  });
});

test('D4: canonical = highest inbound links, tie → most recent', () => {
  const out = detectDuplicates({
    pages: [
      page({ pageId: 'old', lastModified: '2026-01-01T00:00:00Z', inboundLinks: 1 }),
      page({ pageId: 'new', title: 'Authentication Guide v2', lastModified: '2026-06-01T00:00:00Z', inboundLinks: 1 }),
    ],
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings[0].evidence.canonical.ref, 'new');
  });
});

test('D4: judge complementary verdict suppresses the pair', () => {
  const out = detectDuplicates({
    pages: [page(), page({ pageId: 'p2', title: 'Authentication Guide v2', inboundLinks: 0 })],
    judge: async () => ({ verdict: 'complementary', confidence: 0.9 }),
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 0);
    assert.strictEqual(res.judged, 1);
  });
});

test('D4: judge redundant verdict below 0.8 confidence is dropped', () => {
  const out = detectDuplicates({
    pages: [page(), page({ pageId: 'p2', title: 'Authentication Guide v2', inboundLinks: 0 })],
    judge: async () => ({ verdict: 'redundant', confidence: 0.5 }),
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 0);
  });
});

test('D4: judge redundant verdict ≥ 0.8 keeps finding with judged flag', () => {
  const out = detectDuplicates({
    pages: [page(), page({ pageId: 'p2', title: 'Authentication Guide v2', inboundLinks: 0 })],
    judge: async () => ({ verdict: 'redundant', confidence: 0.9 }),
  });
  return out.findingsPromise.then((res) => {
    assert.strictEqual(res.findings.length, 1);
    assert.strictEqual(res.findings[0].evidence.judged, true);
  });
});
