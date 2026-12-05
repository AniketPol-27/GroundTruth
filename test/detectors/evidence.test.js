'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildEvidence, feature, quoteBlock, EV_V } = require('../../src/detectors/evidence');

test('evidence builder: ev_v versioned shape with quotes, links, features', () => {
  const ev = buildEvidence({
    summary: 's',
    explanation: 'e',
    quotes: [quoteBlock({ quote: 'q', sourceKind: 'page', sourceRef: '1', sourceTitle: 't' })],
    links: [{ label: 'L', url: 'https://x' }],
    features: { f: feature('f', 1, 0.5, 'd') },
  });
  assert.strictEqual(ev.ev_v, EV_V);
  assert.strictEqual(ev.ev_v, 1);
  assert.strictEqual(ev.quotes.length, 1);
  assert.strictEqual(ev.quotes[0].source_kind, 'page');
  assert.strictEqual(ev.quotes[0].source_title, 't');
  assert.strictEqual(ev.features.f.value, 1);
});

test('evidence builder: optional fields default to empty, extra payload merges', () => {
  const ev = buildEvidence({ summary: 's', explanation: 'e', extra: { detector: 'orphan', note: 'n' } });
  assert.strictEqual(ev.quotes.length, 0);
  assert.strictEqual(ev.links.length, 0);
  assert.strictEqual(ev.detector, 'orphan');
  assert.strictEqual(ev.note, 'n');
});
