'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { decideScanMode, FULL_RESCAN_DAYS, DELTA_LIMITS } = require('../../src/orchestrate/delta');

const NOW = Date.parse('2026-12-05T00:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();

test('decideScanMode: never-scanned scope → full pass', () => {
  const m = decideScanMode(null, NOW);
  assert.strictEqual(m.full, true);
  assert.strictEqual(m.trigger, 'nightly-full');
  assert.strictEqual(m.windowHours, 24 * 30);
});

test('decideScanMode: last full rescan older than 7 days → full pass', () => {
  const m = decideScanMode(daysAgo(FULL_RESCAN_DAYS + 1), NOW);
  assert.strictEqual(m.full, true);
});

test('decideScanMode: recent full rescan → hourly delta with narrow window', () => {
  const m = decideScanMode(daysAgo(1), NOW);
  assert.strictEqual(m.full, false);
  assert.strictEqual(m.trigger, 'hourly-delta');
  assert.strictEqual(m.windowHours, 24);
  assert.deepStrictEqual(m.limits, DELTA_LIMITS);
});

test('decideScanMode: exactly 7 days boundary → still delta', () => {
  const m = decideScanMode(daysAgo(FULL_RESCAN_DAYS), NOW);
  assert.strictEqual(m.full, false);
});
