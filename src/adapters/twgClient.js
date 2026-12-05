'use strict';
/**
 * Teamwork Graph adapter — enrichment only, behind a canary (spec P4, FLOW D10).
 * Uses api.asUser().requestTeamworkGraph with curated GraphQL queries.
 *
 * VERIFY-ON-DEV: the exact curated query shapes below must be validated against the
 * TWG schema on the dev site (docs: Teamwork Graph API → curated queries). Any failure
 * returns null and the audit falls back to REST-only edges — the core never depends on
 * this file succeeding.
 */
const api = require('@forge/api');

let canaryPassed = null; // cached per cold start

/** Minimal canary query: cheapest possible read. */
async function canary() {
  if (canaryPassed !== null) return canaryPassed;
  try {
    const res = await api.asUser().requestTeamworkGraph(
      'query Canary { __typename }',
      {},
    );
    canaryPassed = res.ok;
  } catch (e) {
    canaryPassed = false;
  }
  if (!canaryPassed) {
    canaryPassed = false;
  }
  return canaryPassed;
}

/**
 * Graph relationships for an issue (issue→page, issue→issue) when available.
 * Returns { issueToPages: string[], issueToIssues: string[] } or null on any failure.
 */
async function graphEdgesForIssue(issueKey) {
  try {
    if (!(await canary())) return null;
    const query = `query EdgesForIssue($key: ID!) {
      issue(id: $key) {
        referencedPages { id title }
        linkedIssues { id key }
      }
    }`;
    const res = await api.asUser().requestTeamworkGraph(query, { key: issueKey });
    if (!res.ok) return null;
    const data = await res.json();
    const issue = data && data.data && data.data.issue;
    if (!issue) return null;
    return {
      issueToPages: (issue.referencedPages || []).map((p) => p.id),
      issueToIssues: (issue.linkedIssues || []).map((i) => i.key),
    };
  } catch (e) {
    return null;
  }
}

module.exports = { canary, graphEdgesForIssue };
