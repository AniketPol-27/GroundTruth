'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toText, headings } = require('../../src/domain/adf');

test('adf.toText extracts paragraphs and headings', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'We deploy on Fridays at 17:00.' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Rollback' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Run rollback.sh, then verify.' }] },
    ],
  };
  const text = toText(adf);
  assert.ok(text.includes('We deploy on Fridays at 17:00.'));
  assert.ok(text.includes('Rollback'));
  assert.ok(text.includes('Run rollback.sh, then verify.'));
});

test('adf.toText handles lists and nested marks', () => {
  const adf = {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One', marks: [{ type: 'strong' }] }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }] },
        ],
      },
    ],
  };
  const text = toText(adf);
  assert.ok(text.includes('One'));
  assert.ok(text.includes('Two'));
});

test('adf.toText degrades gracefully on unknown nodes and strings', () => {
  assert.strictEqual(toText('plain string'), 'plain string');
  assert.strictEqual(toText(null), '');
  assert.ok(toText({ type: 'mysteryNode', content: [{ type: 'text', text: 'inner' }] }).includes('inner'));
});

test('adf.headings lists headings with levels', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Deploy notes' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'body' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Windows' }] },
    ],
  };
  assert.deepStrictEqual(headings(adf), [
    { level: 1, text: 'Deploy notes' },
    { level: 3, text: 'Windows' },
  ]);
});
