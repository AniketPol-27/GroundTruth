'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normalizeIssue, extractMentions } = require('../../src/adapters/jiraClient');

test('extractMentions: issue keys and wiki page URLs, deduplicated', () => {
  const m = extractMentions('Blocked by PAY-12 and PAY-12, see https://x.atlassian.net/wiki/spaces/ENG/pages/42/Runbook and https://x.atlassian.net/wiki/spaces/ENG/pages/42/Runbook');
  assert.deepStrictEqual(m.issueKeys, ['PAY-12']);
  assert.strictEqual(m.pageUrls.length, 1);
});

test('extractMentions: ignores lowercase non-keys', () => {
  const m = extractMentions('refer to pay-1 and ABC-9');
  assert.deepStrictEqual(m.issueKeys, ['ABC-9']);
});

test('normalizeIssue: closed issue (resolution + resolutiondate) → open=false', () => {
  const raw = {
    key: 'PAY-1',
    self: 'https://x.atlassian.net/rest/api/3/issue/1',
    fields: {
      summary: 'Fix login',
      issuetype: { name: 'Epic' },
      priority: { name: 'High' },
      status: { name: 'Done' },
      resolution: { name: 'Done' },
      resolutiondate: '2026-01-02T00:00:00Z',
      created: '2025-12-01T00:00:00Z',
      updated: '2026-01-02T00:00:00Z',
      project: { key: 'PAY', self: 'https://x.atlassian.net/rest/api/3/project/1' },
      issuelinks: [
        { id: '1', type: { name: 'Blocks' }, outwardIssue: { key: 'PAY-2' } },
        { id: '2', type: { name: 'Relates' }, inwardIssue: { key: 'PAY-4' } },
        { id: '3', type: { name: 'Blocks' } }, // metadata-only link: no issue object
      ],
      description: { type: 'doc', content: [] },
      comment: { comments: [{ body: 'relates to PAY-3' }] },
      labels: ['infra'],
    },
  };
  const n = normalizeIssue(raw);
  assert.strictEqual(n.open, false);
  assert.strictEqual(n.isEpic, true);
  assert.strictEqual(n.priority, 'High');
  assert.deepStrictEqual(n.issueLinks, [{ key: 'PAY-2' }, { key: 'PAY-4' }]);
  assert.ok(n.mentionsIssueKeys.includes('PAY-3'));
  assert.strictEqual(n.url, 'https://x.atlassian.net/browse/PAY-1');
  assert.strictEqual(n.projectKey, 'PAY');
});

test('normalizeIssue: open issue with no resolution → open=true', () => {
  const raw = {
    key: 'PAY-5',
    self: 'https://x.atlassian.net/rest/api/3/issue/5',
    fields: { project: { key: 'PAY', self: 'https://x.atlassian.net/rest/api/3/project/1' }, summary: 's', issuetype: { name: 'Task' } },
  };
  const n = normalizeIssue(raw);
  assert.strictEqual(n.open, true);
  assert.strictEqual(n.isEpic, false);
  assert.strictEqual(n.priority, 'Medium');
});
