'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectContradictions } = require('../../src/detectors/contradiction');

const NOW = '2026-12-05T00:00:00Z';

function src(over = {}) {
  return {
    source_kind: 'page',
    source_ref: 'p1',
    title: 'Deploy notes',
    text: 'We deploy on Fridays at 17:00. This process is mandatory for the payments service.',
    url: 'https://example.atlassian.net/wiki/pages/p1',
    ts: '2026-08-02T00:00:00Z',
    labels: [],
    inboundLinks: 1,
    scope_type: 'space',
    scope_id: 'ENG',
    ...over,
  };
}

test('D2: heuristic mode flags Friday vs no-Friday contradiction (S1)', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [
      src(),
      src({
        source_ref: 'adr14',
        title: 'ADR-014 Deploy policy',
        text: 'Decision: no Friday deploys allowed. Deployments happen Monday to Thursday only. Accepted.',
        ts: '2026-11-12T00:00:00Z',
        labels: ['adr', 'decision'],
        accepted: true,
      }),
    ],
  });
  assert.strictEqual(out.findings.length, 1);
  const f = out.findings[0];
  assert.strictEqual(f.type, 'contradiction');
  assert.strictEqual(f.severity, 'S1');
  assert.strictEqual(f.judged === true, false);
  assert.strictEqual(f.evidence.judged, false);
  assert.strictEqual(f.evidence.quotes.length, 2);
  assert.strictEqual(f.evidence.precedence.winner.ref, 'adr14');
  assert.strictEqual(f.repair_hint, 'supersede_note');
});

test('D2: fabricated quotes (model hallucination) are dropped by the validator', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [src()],
    extractClaims: async () => [
      { id: 'c1', subject: 'deploy window', predicate: 'allows', value: 'friday', polarity: 'positive', quote: 'We deploy every Saturday and Sunday at dawn', value_class: 'weekday' },
    ],
  });
  assert.strictEqual(out.findings.length, 0);
  assert.strictEqual(out.candidates, 0);
});

test('D2: temporal suppression ("we used to" vs current)', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [
      src({ text: 'We used to deploy on Fridays at 17:00 before the freeze. This is no longer the process.' }),
      src({
        source_ref: 'p2',
        title: 'Runbook: deploys',
        text: 'Deployments run on Fridays at 17:00 for the payments service.',
        ts: '2026-11-01T00:00:00Z',
      }),
    ],
  });
  assert.strictEqual(out.findings.length, 0);
});

test('D2: supersede relation suppresses the pair', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [
      src(),
      src({
        source_ref: 'p2',
        title: 'Deploy policy v2',
        text: 'No Friday deploys. This page supersedes Deploy notes (see GroundTruth context).',
        ts: '2026-11-01T00:00:00Z',
      }),
    ],
  });
  assert.strictEqual(out.findings.length, 0);
});

test('D2: precedence — newer Accepted ADR wins over older page; loser flagged for supersede note', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [
      src({ title: 'B-notes', ts: '2026-05-01T00:00:00Z', text: 'Deployments happen on Fridays at 17:00 for payments.' }),
      src({
        source_ref: 'adr2',
        title: 'ADR-002',
        text: 'No Friday deploys allowed for payments. Accepted by leadership.',
        ts: '2026-06-01T00:00:00Z',
        labels: ['adr'],
        accepted: true,
      }),
    ],
  });
  assert.strictEqual(out.findings.length, 1);
  assert.strictEqual(out.findings[0].evidence.precedence.winner.ref, 'adr2');
  assert.strictEqual(out.findings[0].evidence.precedence.loser.title, 'B-notes');
});

test('D2: model judge verdict contradicts + conf ≥ 0.75 + matching spans → kept', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [src(), src({
      source_ref: 'p2',
      title: 'Runbook',
      text: 'We never deploy on Fridays. Friday is frozen across all services.',
      ts: '2026-09-01T00:00:00Z',
    })],
    judge: async () => ({
      verdict: 'contradicts',
      confidence: 0.9,
      reason: 'Opposite deploy-window policies.',
      disagreeing_span_a: 'We deploy on Fridays at 17:00',
      disagreeing_span_b: 'We never deploy on Fridays',
    }),
  });
  assert.strictEqual(out.findings.length, 1);
  assert.strictEqual(out.findings[0].evidence.judged, true);
});

test('D2: model judge low confidence (<0.75) is gated out, heuristic fallback not used', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [src(), src({
      source_ref: 'p2',
      title: 'Runbook',
      text: 'We never deploy on Fridays. Friday is frozen across all services.',
      ts: '2026-09-01T00:00:00Z',
    })],
    judge: async () => ({ verdict: 'contradicts', confidence: 0.5, reason: '', disagreeing_span_a: 'We deploy on Fridays at 17:00', disagreeing_span_b: 'We never deploy on Fridays' }),
  });
  assert.strictEqual(out.findings.length, 0);
});

test('D2: model judge throwing → deterministic fallback still finds the conflict', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [src(), src({
      source_ref: 'p2',
      title: 'Runbook',
      text: 'We never deploy on Fridays for the payments service. Freeze applies.',
      ts: '2026-09-01T00:00:00Z',
    })],
    judge: async () => { throw new Error('LLM unavailable'); },
  });
  assert.strictEqual(out.findings.length, 1);
  assert.strictEqual(out.findings[0].evidence.judged, false);
});

test('D2: disjoint topics produce no candidates', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [
      src({ text: 'The office canteen opens at noon. Salad bar on Tuesdays.' }),
      src({ source_ref: 'p2', title: 'Parking', text: 'Visitors park in lot B. Trucks register at reception.', ts: '2026-10-01T00:00:00Z' }),
    ],
  });
  assert.strictEqual(out.findings.length, 0);
});

test('D2: identical-polarity near-identical quotes are not conflicts', async () => {
  const out = await detectContradictions({
    now: NOW,
    sources: [
      src({ text: 'We deploy on Fridays at 17:00 with approvals from the payments team.' }),
      src({ source_ref: 'p2', title: 'Wiki copy', text: 'We deploy on Fridays at 17:00 with approvals from the payments lead.', ts: '2026-10-01T00:00:00Z' }),
    ],
  });
  assert.strictEqual(out.findings.length, 0);
});
