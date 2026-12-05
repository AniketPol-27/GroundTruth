'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { deterministicDraft } = require('../../src/services/repairs');

function finding(over = {}) {
  return {
    gtKey: 'GT-000001',
    type: 'staleness',
    severity: 'S1',
    evidence: {
      summary: 'Page is 200 days old with 8 issues resolved since',
      links: [{ label: 'Page X', url: 'https://x' }],
    },
    ...over,
  };
}

test('deterministicDraft: draft_update proposes review text, no auto-application', () => {
  const d = deterministicDraft(finding(), 'draft_update');
  assert.ok(d.draft_markdown.includes('proposal'));
  assert.ok(d.draft_markdown.includes('GT-000001'));
  assert.strictEqual(d.assumptions.length, 0);
});

test('deterministicDraft: link_suggestions converts evidence links', () => {
  const d = deterministicDraft(finding({ type: 'orphan' }), 'link_suggestions');
  assert.strictEqual(d.suggestions.length, 1);
  assert.strictEqual(d.suggestions[0].url, 'https://x');
});

test('deterministicDraft: merge_plan lists redirect steps for non-canonical members', () => {
  const d = deterministicDraft(finding({
    type: 'duplicate',
    evidence: { canonical: { ref: 'p1', title: 'Canonical' }, members: [{ ref: 'p1', title: 'Canonical' }, { ref: 'p2', title: 'Copy' }] },
  }), 'merge_plan');
  assert.strictEqual(d.plan.canonical, 'Canonical');
  assert.ok(d.plan.steps[0].includes('Copy'));
  assert.ok(d.plan.steps[0].includes('Canonical'));
});

test('deterministicDraft: supersede_note names the winner', () => {
  const d = deterministicDraft(finding({
    type: 'contradiction',
    evidence: { precedence: { winner: { title: 'ADR-014' }, loser: { title: 'Deploy notes' } }, winning_quote: 'No Friday deploys allowed' },
  }), 'supersede_note');
  assert.ok(d.note.includes('ADR-014'));
  assert.ok(d.note.includes('GT-000001'));
});

test('deterministicDraft: owner_proposal reports basis', () => {
  const d = deterministicDraft(finding({ type: 'owner', evidence: { owner: 'Ada', owner_basis: 'maintainer property' } }), 'owner_proposal');
  assert.strictEqual(d.candidates[0].owner, 'Ada');
  assert.strictEqual(d.candidates[0].basis, 'maintainer property');
});
