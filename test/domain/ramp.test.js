'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ramp, clamp01, downgradeSeverity, subscore, healthScore, normaliser, daysBetween } = require('../../src/domain/ramp');

test('clamp01 clamps into [0,1]', () => {
  assert.strictEqual(clamp01(-0.5), 0);
  assert.strictEqual(clamp01(0.42), 0.42);
  assert.strictEqual(clamp01(2), 1);
  assert.strictEqual(clamp01(NaN), 0);
});

test('ramp boundaries: 0 below lo, 1 above hi, linear between', () => {
  assert.strictEqual(ramp(10, 30, 180), 0);
  assert.strictEqual(ramp(200, 30, 180), 1);
  assert.strictEqual(ramp(30, 30, 180), 0);
  assert.strictEqual(ramp(180, 30, 180), 1);
  assert.strictEqual(ramp(105, 30, 180), 0.5); // midpoint
  assert.ok(Math.abs(ramp(60, 30, 180) - (30 / 150)) < 1e-9);
  assert.strictEqual(ramp(NaN, 30, 180), 0);
});

test('downgradeSeverity: S1→S2→S3→S4→S4', () => {
  assert.strictEqual(downgradeSeverity('S1'), 'S2');
  assert.strictEqual(downgradeSeverity('S2'), 'S3');
  assert.strictEqual(downgradeSeverity('S3'), 'S4');
  assert.strictEqual(downgradeSeverity('S4'), 'S4');
});

test('normaliser clamps to [3,40]', () => {
  assert.strictEqual(normaliser(5), 3);
  assert.strictEqual(normaliser(400), 40);
  assert.strictEqual(normaliser(100), 10);
});

test('subscore: zero findings → 100; heavy findings → floor', () => {
  assert.strictEqual(subscore([], 100), 100);
  // 4 findings S1 (weight 4) = 16; normaliser = 10 → 1 - 1.6 → clamped 0 → 0
  const f = [{ severity: 'S1' }, { severity: 'S1' }, { severity: 'S1' }, { severity: 'S1' }];
  assert.strictEqual(subscore(f, 100), 0);
  // 1 finding S2 (2.5); normaliser 10 → 1 - 0.25 → 75
  assert.strictEqual(subscore([{ severity: 'S2' }], 100), 75);
});

test('healthScore: all-perfect subscores → 100; all-zero → 0', () => {
  const perfect = { staleness: 100, contradiction: 100, orphan: 100, duplicate: 100, owner: 100 };
  assert.strictEqual(healthScore(perfect), 100);
  const broken = { staleness: 0, contradiction: 0, orphan: 0, duplicate: 0, owner: 0 };
  assert.strictEqual(healthScore(broken), 0);
});

test('healthScore: weights are respected (contradiction weighs double orphan)', () => {
  const sub = { staleness: 100, contradiction: 50, orphan: 100, duplicate: 100, owner: 100 };
  const s = healthScore(sub);
  // expected: 100 - (0.30 * 50)/1 = 85
  assert.strictEqual(s, 85);
});

test('daysBetween handles ISO strings', () => {
  assert.ok(Math.abs(daysBetween('2026-01-10T00:00:00Z', '2026-01-01T00:00:00Z') - 9) < 1e-6);
});
