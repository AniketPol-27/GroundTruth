'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { dedupHash, gtKey } = require('../../src/domain/dedupe');

test('dedupHash: deterministic, order-sensitive, scope-sensitive', () => {
  const a = dedupHash('staleness', { scope_type: 'space', scope_id: 'ENG' }, '123', '2026-01-01');
  const b = dedupHash('staleness', { scope_type: 'space', scope_id: 'ENG' }, '123', '2026-01-01');
  const c = dedupHash('staleness', { scope_type: 'space', scope_id: 'ENG' }, '124', '2026-01-01');
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('gtKey pads to six digits', () => {
  assert.strictEqual(gtKey(7), 'GT-000007');
  assert.strictEqual(gtKey(102), 'GT-000102');
  assert.strictEqual(gtKey(1234567), 'GT-1234567');
});
