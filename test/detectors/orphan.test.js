'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectOrphans } = require('../../src/detectors/orphan');

const NOW = '2026-12-05T00:00:00Z';
const days = (n) => new Date(new Date(NOW).getTime() - n * 86400000).toISOString();

function issue(over = {}) {
  return {
    key: 'PAY-10',
    url: 'https://example.atlassian.net/browse/PAY-10',
    summary: 'Refactor billing webhook retries',
    created: days(45),
    updated: days(45),
    open: true,
    priority: 'Medium',
    issueType: 'task',
    projectKey: 'PAY',
    comments: [],
    issueLinks: [],
    mentionsIssueKeys: [],
    mentionsPageUrls: [],
    pageReferences: 0,
    twgEdges: 0,
    ...over,
  };
}

test('D3: open + old + zero edges → orphan finding', () => {
  const out = detectOrphans({ now: NOW, issues: [issue()] });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].type, 'orphan');
  assert.strictEqual(out[0].severity, 'S2');
  assert.ok(out[0].evidence.summary.includes('zero context edges'));
});

test('D3: issue link counts as context edge', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ issueLinks: [{ key: 'PAY-2' }] })] });
  assert.strictEqual(out.length, 0);
});

test('D3: description mentioning another issue key counts', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ mentionsIssueKeys: ['PAY-3'] })] });
  assert.strictEqual(out.length, 0);
});

test('D3: page referencing the issue key counts (reverse reference)', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ pageReferences: 1 })] });
  assert.strictEqual(out.length, 0);
});

test('D3: TWG edge counts', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ twgEdges: 2 })] });
  assert.strictEqual(out.length, 0);
});

test('D3: age < 7 days never fires', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ created: days(3) })] });
  assert.strictEqual(out.length, 0);
});

test('D3: closed issue never fires', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ open: false })] });
  assert.strictEqual(out.length, 0);
});

test('D3: epic with no edges → S1', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ issueType: 'epic', summary: 'Billing v2 migration' })] });
  assert.strictEqual(out[0].severity, 'S1');
});

test('D3: High priority with no edges → S1', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ priority: 'High' })] });
  assert.strictEqual(out[0].severity, 'S1');
});

test('D3: ≥3 comments downgrades severity and records note', () => {
  const out = detectOrphans({
    now: NOW,
    issues: [issue({ priority: 'High', comments: [{}, {}, {}] })],
  });
  assert.strictEqual(out[0].severity, 'S2');
  assert.ok(out[0].evidence.note.includes('3 comments'));
});

test('D3: self-mention does not count as an edge', () => {
  const out = detectOrphans({ now: NOW, issues: [issue({ mentionsIssueKeys: ['PAY-10'] })] });
  assert.strictEqual(out.length, 1);
});
