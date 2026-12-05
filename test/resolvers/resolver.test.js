'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { __setStoreForTests } = require('../../src/persist/store');

function makeMockStore() {
  const findings = [
    {
      id: 1, gtKey: 'GT-000001', dedupHash: 'h1', type: 'contradiction', severity: 'S1', score: 0.9,
      scopeType: 'space', scopeId: 'ENG', subjectKind: 'pair', subjectRef: 'p1|p2', subjectTitle: 'A ↔ B',
      evidence: {
        ev_v: 1, summary: 'Contradiction between A and B',
        quotes: [{ quote: 'q' }],
        precedence: { winner: { ref: 'p1', title: 'ADR-014' }, loser: { ref: 'p2', title: 'Deploy notes' } },
      },
      status: 'open', firstSeenTs: '2026-12-01', lastSeenTs: '2026-12-01', resolvedTs: null, runId: 1,
    },
    {
      id: 2, gtKey: 'GT-000002', dedupHash: 'h2', type: 'orphan', severity: 'S2', score: 2.5,
      scopeType: 'space', scopeId: 'ENG', subjectKind: 'issue', subjectRef: 'PAY-12', subjectTitle: 'Floating task',
      evidence: { ev_v: 1, summary: 'PAY-12 has no context edges', quotes: [] },
      status: 'resolved', firstSeenTs: '2026-12-01', lastSeenTs: '2026-12-01', resolvedTs: '2026-12-02', runId: 1,
    },
  ];
  const scores = [{ total: 62.5, subscores: { staleness: 70, contradiction: 50, orphan: 80, duplicate: 100, owner: 100 }, weights: null, coverageFlag: 'ok', runId: 1, ts: '2026-12-01T02:00:00Z' }];
  const repairs = [];
  let nextId = 1;
  return {
    backend: 'kvs',
    async getLatestScore() { return scores[0] || null; },
    async listScoreHistory() { return scores.map((s) => ({ total: s.total, subscores: s.subscores, ts: s.ts })); },
    async listFindings({ status } = {}) {
      return status === 'ALL' ? findings : findings.filter((f) => ['open', 'acknowledged'].includes(f.status));
    },
    async getFinding(gtKey) { return findings.find((f) => f.gtKey === gtKey) || null; },
    async setFindingStatus(gtKey, status) {
      const f = findings.find((x) => x.gtKey === gtKey);
      if (f) f.status = status;
      return f;
    },
    async insertRepair({ kind }) { const r = { id: nextId++, kind, status: 'drafted' }; repairs.push(r); return r; },
    async listRepairs() { return repairs; },
    async updateRepair(id, patch) { const r = repairs.find((x) => x.id === id); if (r) Object.assign(r, patch); return r; },
    async listBenchmarkCases() { return [{ seedKey: 'CT-01', expected: { type: 'contradiction', subject_refs: ['p1'] } }]; },
  };
}

async function loadResolver() {
  const mod = await import('../../src/resolvers/index.js');
  return mod.handler;
}

// Invoke a resolver definition exactly the way the Forge runtime does.
async function call(handler, functionKey, payload) {
  return handler({ call: { functionKey, payload, jobId: undefined }, context: {} });
}

test('resolver getDashboard: score + counts + top findings with meta chips', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const res = await call(handler, 'getDashboard', { scopeType: 'space', scopeId: 'ENG' });
  assert.strictEqual(res.meta.backend, 'kvs');
  assert.strictEqual(res.score.total, 62.5);
  assert.strictEqual(res.counts.bySeverity.S1, 1);
  assert.strictEqual(res.topFindings[0].gtKey, 'GT-000001');
  assert.strictEqual(res.meta.canary.twg, false); // outside Forge runtime → honest fallback chip
});

test('resolver getFindings: default hides resolved; ALL includes them', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const open = await call(handler, 'getFindings', { scopeType: 'space', scopeId: 'ENG' });
  assert.strictEqual(open.findings.length, 1);
  const all = await call(handler, 'getFindings', { scopeType: 'space', scopeId: 'ENG', status: 'ALL' });
  assert.strictEqual(all.findings.length, 2);
});

test('resolver draftRepair → creates proposal, never applies (P2), names the winner', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const res = await call(handler, 'draftRepair', { gtKey: 'GT-000001' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.proposal_only, true);
  assert.strictEqual(res.repair.status, 'drafted');
  assert.ok(res.payload.note.includes('ADR-014'));
  assert.ok(res.payload.note.includes('GT-000001'));
});

test('resolver setFindingStatus persists and returns updated finding', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const res = await call(handler, 'setFindingStatus', { gtKey: 'GT-000002', status: 'false_positive', actor: 'tester' });
  assert.strictEqual(res.finding.status, 'false_positive');
});

test('resolver exportCsv: header + escaped rows', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const res = await call(handler, 'exportCsv', { scopeType: 'space', scopeId: 'ENG' });
  const lines = res.csv.split('\n');
  assert.ok(lines[0].startsWith('gt_key,type,severity'));
  assert.ok(lines[1].includes('GT-000001'));
  assert.strictEqual(res.count, 2);
});

test('resolver getBenchmark: pre-registered case matched → recall 1.0', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const res = await call(handler, 'getBenchmark', {});
  assert.strictEqual(res.summary.detected, 1);
  assert.strictEqual(res.summary.recall, 1);
});

test('resolver getIssueContext: adapter failure degrades to 0 pages, findings still matched', async () => {
  __setStoreForTests(makeMockStore());
  const handler = await loadResolver();
  const res = await call(handler, 'getIssueContext', { issueKey: 'PAY-12' });
  assert.strictEqual(res.pagesReferencing, 0); // canary/REST unavailable outside runtime
  assert.strictEqual(res.related.length, 1);
  assert.strictEqual(res.related[0].gtKey, 'GT-000002');
});
