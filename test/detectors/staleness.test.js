'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectStaleness, THRESHOLD } = require('../../src/detectors/staleness');

const NOW = '2026-12-05T00:00:00Z';
const days = (n, from = NOW) => new Date(new Date(from).getTime() - n * 86400000).toISOString();

function page(over = {}) {
  return {
    pageId: 'p1',
    title: 'Deploy notes',
    spaceId: 'ENG',
    lastModified: days(30),
    version: 3,
    labels: [],
    text: 'We deploy on Fridays at 17:00.',
    url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/p1',
    inboundLinks: 0,
    issues: [
      { key: 'PAY-1', resolvedAt: days(5), open: false, priority: 'Medium', url: 'https://example.atlassian.net/browse/PAY-1' },
    ],
    ...over,
  };
}

test('D1: no linked issues → no candidates, no findings', () => {
  const out = detectStaleness({ now: NOW, pages: [page({ issues: [] })] });
  assert.strictEqual(out.length, 0);
});

test('D1: no post-edit churn (resolutions before lastModified) never fires', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({ lastModified: days(1), issues: [{ key: 'PAY-1', resolvedAt: days(20), open: false, priority: 'Low' }] })],
  });
  assert.strictEqual(out.length, 0);
});

test('D1: resolvedAt == lastModified is excluded from churn', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({ lastModified: days(10), issues: [{ key: 'PAY-1', resolvedAt: days(10), open: false, priority: 'Low' }] })],
  });
  assert.strictEqual(out.length, 0);
});

test('D1: fresh page + tiny churn stays below threshold', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({ lastModified: days(3), issues: [{ key: 'PAY-1', resolvedAt: days(1), open: false, priority: 'Low' }] })],
  });
  assert.strictEqual(out.length, 0);
});

test('D1: old page + high churn fires with score ≥ 0.65 and full evidence', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({
      lastModified: days(180),
      inboundLinks: 6,
      issues: Array.from({ length: 12 }, (_, i) => ({ key: `PAY-${i}`, resolvedAt: days(i + 1), open: false, priority: 'Medium' })),
    })],
  });
  assert.strictEqual(out.length, 1);
  const f = out[0];
  assert.strictEqual(f.type, 'staleness');
  assert.ok(f.score >= THRESHOLD, `score ${f.score}`);
  assert.strictEqual(f.evidence.ev_v, 1);
  assert.ok(f.evidence.features.age_days);
  assert.ok(f.evidence.features.post_edit_churn.value === 12);
  assert.ok(f.evidence.timeline.linked_issues_resolved_after.length === 12);
  assert.strictEqual(f.severity, 'S2');
});

test('D1: criticality boost caps at 1.30 even with many inbound links', () => {
  const many = detectStaleness({ now: NOW, pages: [page({ inboundLinks: 40, lastModified: days(180) })] });
  const capped = detectStaleness({ now: NOW, pages: [page({ inboundLinks: 6, lastModified: days(180) })] });
  assert.strictEqual(many[0].score, capped[0].score);
});

test('D1: critical label (runbook/adr/decision) escalates to S1', () => {
  const out = detectStaleness({ now: NOW, pages: [page({ labels: ['runbook'], lastModified: days(180), inboundLinks: 6 })] });
  assert.strictEqual(out[0].severity, 'S1');
});

test('D1: referenced by open High/Highest issue escalates to S1', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({ lastModified: days(180), inboundLinks: 6, issues: [{ key: 'PAY-9', resolvedAt: days(2), open: true, priority: 'Highest' }] })],
  });
  assert.strictEqual(out[0].severity, 'S1');
});

test('D1: evidence carries the newest resolved issue and quotes', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({ lastModified: days(180), inboundLinks: 4 })],
  });
  const ev = out[0].evidence;
  assert.ok(ev.quotes.length >= 1);
  assert.ok(ev.links.some((l) => l.label.includes('PAY-1')));
  assert.ok(ev.summary.includes('Deploy notes'));
});

test('D1: negative churn gap (all churn before lastModified) contributes zero', () => {
  const out = detectStaleness({
    now: NOW,
    pages: [page({
      lastModified: days(5),
      issues: [{ key: 'PAY-1', resolvedAt: days(30), open: false, priority: 'Low' }],
    })],
  });
  assert.strictEqual(out.length, 0);
});
