'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectOwnerGaps } = require('../../src/detectors/ownerGap');

const NOW = new Date('2026-12-05T00:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000).toISOString();

function artifact(over = {}) {
  return {
    pageId: 'p1',
    title: 'Payments runbook',
    url: 'https://example.atlassian.net/wiki/pages/p1',
    spaceId: 'ENG',
    labels: ['runbook'],
    inboundLinks: 0,
    openIssueRefs: 0,
    lastModified: daysAgo(30),
    lastEditor: { ts: daysAgo(30), name: 'Maya', active: true },
    stalenessScore: 0,
    ...over,
  };
}

test('D5: critical by open-issue refs (≥3) with no owner → finding', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ labels: [], openIssueRefs: 3, lastEditor: null })] });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].severity, 'S2');
});

test('D5: critical by label (runbook) with no owner → finding', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ lastEditor: null })] });
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].evidence.summary.includes('no identifiable maintainer'));
});

test('D5: not critical (no label, few refs, few links) → nothing', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ labels: [], openIssueRefs: 1, inboundLinks: 2, lastEditor: null })] });
  assert.strictEqual(out.length, 0);
});

test('D5: active last editor (≤90d) is an owner signal → nothing', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ lastEditor: { ts: daysAgo(10), name: 'Maya' } })] });
  assert.strictEqual(out.length, 0);
});

test('D5: inactive last editor (>90d) → finding', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ lastEditor: { ts: daysAgo(147), name: 'R. Iyer' } })] });
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].evidence.explanation.includes('inactive'));
});

test('D5: component lead is an owner signal → nothing', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ componentLead: 'Sam' })] });
  assert.strictEqual(out.length, 0);
});

test('D5: maintainer property with inactive editor → finding, owner named', () => {
  const out = detectOwnerGaps({
    now: NOW,
    artifacts: [artifact({ maintainerProperty: 'Ada', lastEditor: { ts: daysAgo(120), name: 'Ada' } })],
  });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].evidence.owner, 'Ada');
});

test('D5: top contributor signal but stale artifact → finding (inactive owner)', () => {
  const out = detectOwnerGaps({
    now: NOW,
    artifacts: [artifact({ lastEditor: null, topContributor: { name: 'Rahul', ts: daysAgo(200) } })],
  });
  assert.strictEqual(out.length, 1);
  assert.ok(out[0].evidence.summary.includes('Rahul'));
});

test('D5: also stale (staleness ≥ 0.65) escalates to S1', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ lastEditor: null, stalenessScore: 0.8 })] });
  assert.strictEqual(out[0].severity, 'S1');
});

test('D5: inbound links ≥ 5 marks critical even without labels', () => {
  const out = detectOwnerGaps({ now: NOW, artifacts: [artifact({ labels: [], inboundLinks: 6, lastEditor: null })] });
  assert.strictEqual(out.length, 1);
});
