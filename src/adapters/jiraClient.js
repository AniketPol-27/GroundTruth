'use strict';
/**
 * Jira REST v3 adapter (asUser). The ONLY file that talks to Jira.
 * Covers: project search, issue search (JQL), comments, links, user activity.
 */
const api = require('@forge/api');

const ISSUE_FIELDS = 'summary,issuetype,priority,status,created,updated,resolution,resolutiondate,issuelinks,description,comment,labels,project,assignee';

/** POST /rest/api/3/search/jql with pagination (current Jira Cloud search). */
async function searchIssues(jql, { fields = ISSUE_FIELDS, maxResults = 50, maxPages = 10 } = {}) {
  const issues = [];
  let nextPageToken = undefined;
  for (let page = 0; page < maxPages; page++) {
    const body = { jql, fields, maxResults };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await api.asUser().requestJira('/rest/api/3/search/jql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Jira search failed ${res.status}: ${await res.text()}`);
    const data = await res.json();
    issues.push(...(data.issues || []));
    nextPageToken = data.nextPageToken;
    if (!nextPageToken) break;
  }
  return issues;
}

/** Extract issue-key and page-URL mentions from a text blob. */
function extractMentions(text) {
  const issueKeys = [...new Set(String(text || '').match(/\b[A-Z][A-Z0-9]+-\d+\b/g) || [])];
  const pageUrls = [...new Set(String(text || '').match(/https?:\/\/[^\s"'<>]*\/wiki\/[^\s"'<>]*/g) || [])];
  return { issueKeys, pageUrls };
}

/** Normalize a raw Jira issue into the shape detectors expect. */
function normalizeIssue(raw) {
  const f = raw.fields || {};
  const comments = (f.comment && f.comment.comments) || [];
  // REST v3 issuelinks carry the linked issue under `inwardIssue` / `outwardIssue`
  // (the other keys are link-type/relationship metadata).
  const links = (f.issuelinks || [])
    .filter((l) => l && (l.inwardIssue || l.outwardIssue))
    .map((l) => ({ key: (l.inwardIssue || l.outwardIssue).key }));
  const description = f.description || '';
  const commentText = comments.map((c) => c.body || '').join(' ');
  const mentions = extractMentions(`${JSON.stringify(description)} ${JSON.stringify(commentText)}`);
  return {
    key: raw.key,
    url: `${String(f.project && f.project.self || '').split('/rest/api/3')[0] || 'https://invalid'}/browse/${raw.key}`,
    summary: f.summary || '',
    issueType: (f.issuetype && (f.issuetype.name || '').toLowerCase()) || 'task',
    isEpic: (f.issuetype && (f.issuetype.name || '').toLowerCase().includes('epic')) || Boolean(f.epic) || false,
    priority: (f.priority && f.priority.name) || 'Medium',
    status: (f.status && f.status.name) || '',
    open: !f.resolution || !f.resolutiondate,
    created: f.created,
    updated: f.updated,
    resolutiondate: f.resolutiondate || null,
    projectKey: (f.project && f.project.key) || '',
    comments: comments.map((c) => ({ body: c.body, author: c.author && c.author.displayName, ts: c.created })),
    issueLinks: links,
    mentionsIssueKeys: mentions.issueKeys,
    mentionsPageUrls: mentions.pageUrls,
    pageReferences: 0, // filled by runAudit via Confluence reverse-reference search
    twgEdges: 0,       // filled by runAudit via TWG when canary passes
    description,
    labels: f.labels || [],
  };
}

async function listProjectIssues(projectKey, { updatedAfter } = {}) {
  const jql = updatedAfter
    ? `project = "${projectKey}" AND updated >= "${updatedAfter}" ORDER BY updated DESC`
    : `project = "${projectKey}" ORDER BY updated DESC`;
  const raw = await searchIssues(jql, { maxResults: 50, maxPages: 4 });
  return raw.map(normalizeIssue);
}

async function listProjects() {
  const res = await api.asUser().requestJira('/rest/api/3/project/search?maxResults=50');
  if (!res.ok) throw new Error(`Jira project search failed ${res.status}`);
  const data = await res.json();
  return (data.values || []).map((p) => ({ key: p.key, name: p.name }));
}

/** Active flag for a user (owner-gap inactivity checks). */
async function getUser(accountId) {
  const res = await api.asUser().requestJira(api.route`/rest/api/3/user?accountId=${accountId}`);
  if (!res.ok) return null;
  return res.json();
}

/** Post a comment (approved repair application, asUser). body is ADF. */
async function addComment(issueKey, adfBody) {
  const res = await api.asUser().requestJira(api.route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body: adfBody }),
  });
  if (!res.ok) throw new Error(`Jira comment failed ${res.status}: ${await res.text()}`);
  return res.json();
}

module.exports = { searchIssues, normalizeIssue, listProjectIssues, listProjects, getUser, addComment, extractMentions, ISSUE_FIELDS };
