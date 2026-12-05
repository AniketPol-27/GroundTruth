'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createBudget, DEFAULT_CAPS } = require('../../src/orchestrate/budgets');

test('budgets: default caps match spec §10.4', () => {
  assert.strictEqual(DEFAULT_CAPS.extractClaims, 40);
  assert.strictEqual(DEFAULT_CAPS.judgeContradiction, 200);
  assert.strictEqual(DEFAULT_CAPS.semanticStaleness, 25);
  assert.strictEqual(DEFAULT_CAPS.judgeDuplicate, 60);
  assert.strictEqual(DEFAULT_CAPS.draftRepair, 15);
});

test('budgets: trySpend returns true under the cap, false after', () => {
  const b = createBudget({ judgeContradiction: 2 });
  assert.strictEqual(b.trySpend('judgeContradiction'), true);
  assert.strictEqual(b.trySpend('judgeContradiction'), true);
  assert.strictEqual(b.trySpend('judgeContradiction'), false);
  assert.strictEqual(b.used.judgeContradiction, 3); // attempt counted
});

test('budgets: uncapped actions always allowed', () => {
  const b = createBudget({});
  assert.strictEqual(b.trySpend('unknownAction'), true);
  assert.strictEqual(b.trySpend('unknownAction'), true);
});

test('budgets: snapshot + totalUsed', () => {
  const b = createBudget({ draftRepair: 2 });
  b.trySpend('draftRepair');
  b.trySpend('draftRepair');
  b.trySpend('extractClaims');
  assert.strictEqual(b.totalUsed(), 3);
  assert.deepStrictEqual(b.snapshot(), { draftRepair: 2, extractClaims: 1 });
});

test('budgets: overrides merge with defaults', () => {
  const b = createBudget({ extractClaims: 5 });
  assert.strictEqual(b.limits.judgeContradiction, DEFAULT_CAPS.judgeContradiction);
  assert.strictEqual(b.limits.extractClaims, 5);
});
