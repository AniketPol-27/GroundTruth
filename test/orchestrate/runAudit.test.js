'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { __setStoreForTests } = require('../../src/persist/store');
const { runAuditForScope } = require('../../src/orchestrate/runAudit');

function makeMockStore() {
  const calls = { runs: [], findings: [], scores: [] };
  return {
    backend: 'sql',
    async insertRun(r) { calls.runs.push(r); return calls.runs.length; },
    async upsertFindings(scopeType, scopeId, findings, runId) { calls.findings.push({ scopeType, scopeId, findings, runId }); return { inserted: findings.length, updated: 0, skipped: 0 }; },
    async insertScore(s) { calls.scores.push(s); return calls.scores.length; },
    calls,
  };
}

const NOW = '2026-12-05T00:00:00Z';
const days = (n) => new Date(new Date(NOW).getTime() - n * 86400000).toISOString();

function fixtureData() {
  const stalePage = {
    pageId: 'p-stale', title: 'Stale runbook', spaceId: 'ENG', lastModified: days(200), version: 2,
    labels: ['runbook'], text: 'Ops procedure for the seeded service.', url: 'https://x', inboundLinks: 4,
    headings: [],
    issues: Array.from({ length: 8 }, (_, i) => ({ key: `PAY-${i}`, resolvedAt: days(i + 2), open: false, priority: 'Medium', url: 'https://x' })),
  };
  const orphan = {
    key: 'ORPHAN-1', url: 'https://x', summary: 'Floating epic', issueType: 'epic', isEpic: true,
    priority: 'Medium', open: true, created: days(45), updated: days(45), projectKey: 'PAY',
    comments: [], issueLinks: [], mentionsIssueKeys: [], mentionsPageUrls: [], pageReferences: 0, twgEdges: 0,
  };
  return {
    pages: [stalePage],
    issues: [orphan],
    corpus: [{
      source_kind: 'page', source_ref: 'p-stale', title: 'Stale runbook',
      text: 'We deploy on Fridays at 17:00 for the payments service.', url: 'https://x',
      ts: days(200), labels: ['runbook'], inboundLinks: 4, scope_type: 'space', scope_id: 'ENG',
    },
    {
      source_kind: 'page', source_ref: 'p-adr', title: 'ADR-014',
      text: 'No Friday deploys allowed for the payments service.', url: 'https://x',
      ts: days(30), labels: ['adr'], accepted: true, inboundLinks: 1, scope_type: 'space', scope_id: 'ENG',
    }],
    coverage: { pages_total: 2, pages_read: 2, issues_fetched: 1, notes: [] },
  };
}

test('runAuditForScope: full pipeline over injected data — findings persisted, score computed, run recorded', async () => {
  const store = makeMockStore();
  __setStoreForTests(store);
  const res = await runAuditForScope({
    scopeType: 'space',
    scopeId: 'ENG',
    dataProvider: fixtureData,
  });

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.backend, 'sql');
  assert.strictEqual(res.runId, 1);

  // staleness + orphan + owner (runbook with no owner) + contradiction all detected
  const types = store.calls.findings[0].findings.map((f) => f.type).sort();
  assert.deepStrictEqual(types, ['contradiction', 'orphan', 'owner', 'staleness']);
  const byType = Object.fromEntries(store.calls.findings[0].findings.map((f) => [f.type, f]));
  assert.strictEqual(byType.orphan.severity, 'S1'); // epic
  assert.strictEqual(byType.staleness.severity, 'S1'); // runbook label
  assert.strictEqual(byType.owner.severity, 'S1'); // also stale → S1
  assert.strictEqual(byType.contradiction.evidence.precedence.winner.ref, 'p-adr');

  // dedup hashes stamped on everything
  for (const f of store.calls.findings[0].findings) {
    assert.match(f.dedupHash, /^[0-9a-f]{64}$/);
  }

  // score + run row recorded
  assert.strictEqual(store.calls.scores.length, 1);
  assert.ok(store.calls.scores[0].total < 100);
  assert.strictEqual(store.calls.runs.length, 1);
  assert.strictEqual(store.calls.runs[0].detector, 'full');
  assert.strictEqual(res.counts.kept, 4);
});

test('runAuditForScope: dedup hashes are stable across identical runs (idempotent re-detect)', async () => {
  const store = makeMockStore();
  __setStoreForTests(store);
  await runAuditForScope({ scopeType: 'space', scopeId: 'ENG', dataProvider: fixtureData });
  await runAuditForScope({ scopeType: 'space', scopeId: 'ENG', dataProvider: fixtureData });
  const h1 = store.calls.findings[0].findings.map((f) => f.dedupHash).sort();
  const h2 = store.calls.findings[1].findings.map((f) => f.dedupHash).sort();
  assert.deepStrictEqual(h1, h2);
});

test('runAuditForScope: empty scope → healthy score with low_data flag', async () => {
  const store = makeMockStore();
  __setStoreForTests(store);
  const res = await runAuditForScope({
    scopeType: 'space',
    scopeId: 'EMPTY',
    dataProvider: async () => ({ pages: [], issues: [], corpus: [], coverage: { notes: [] } }),
  });
  assert.strictEqual(res.score.total, 100);
  assert.strictEqual(res.score.coverage_flag, 'low_data');
});
