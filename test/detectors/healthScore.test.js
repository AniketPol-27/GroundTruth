'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeHealthScore, LOW_DATA_THRESHOLD } = require('../../src/detectors/healthScore');

test('D6: healthy scope (no findings, enough artifacts) → 100', () => {
  const s = computeHealthScore({ artifactCount: 100, findingsByDetector: {} });
  assert.strictEqual(s.total, 100);
  assert.strictEqual(s.coverage_flag, 'ok');
});

test('D6: low-data scopes are flagged honestly', () => {
  const s = computeHealthScore({ artifactCount: 5, findingsByDetector: {} });
  assert.strictEqual(s.coverage_flag, 'low_data');
  assert.strictEqual(LOW_DATA_THRESHOLD, 10);
});

test('D6: subscore formula — one S2 finding over 100 artifacts → 75', () => {
  const s = computeHealthScore({ artifactCount: 100, findingsByDetector: { orphan: [{ severity: 'S2' }] } });
  assert.strictEqual(s.subscores.orphan, 75);
});

test('D6: heavier defects pull the total below lighter ones', () => {
  const heavy = computeHealthScore({ artifactCount: 100, findingsByDetector: { contradiction: [{ severity: 'S1' }, { severity: 'S1' }] } });
  const light = computeHealthScore({ artifactCount: 100, findingsByDetector: { owner: [{ severity: 'S4' }] } });
  assert.ok(heavy.total < light.total);
});

test('D6: missing detector buckets count as healthy', () => {
  const s = computeHealthScore({ artifactCount: 50, findingsByDetector: { staleness: [{ severity: 'S3' }] } });
  assert.strictEqual(s.subscores.contradiction, 100);
  // normaliser = 50/10 = 5; one S3 (1.2) → 1 − 1.2/5 = 0.76 → 76
  assert.strictEqual(s.subscores.staleness, 76);
});

test('D6: audited vs total coverage is carried through', () => {
  const s = computeHealthScore({ artifactCount: 64, audited: 61, findingsByDetector: {} });
  assert.strictEqual(s.audited, 61);
  assert.strictEqual(s.artifact_count, 64);
});
