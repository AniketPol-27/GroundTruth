'use strict';
/**
 * D3 — Orphan Work (context islands). Spec §D3. PURE.
 *
 * orphan(i) iff open(i) AND age_days ≥ 7 AND context_degree(i) = 0.
 * Context edges (any one suffices): issue links; description/comment mentions of another
 * issue key or page URL; a Confluence page referencing the issue key; TWG edges.
 * Severity: S1 for epics & priority ∈ {Highest, High}; S2 otherwise; downgrade one level
 * if the issue has ≥3 comments (some social context — recorded as note).
 */

const { HIGH_PRIORITIES, daysBetween, downgradeSeverity } = require('../domain/ramp');
const { buildEvidence, feature, quoteBlock } = require('./evidence');

const MIN_AGE_DAYS = 7;

/**
 * @param {Object} input
 * @param {string} input.now
 * @param {Array<Object>} input.issues each: {key, url, summary, created, updated, open,
 *   priority, issueType, comments[], issueLinks[], mentionsIssueKeys[], mentionsPageUrls[],
 *   pageReferences (count of pages whose body references key), twgEdges}
 */
function detectOrphans({ now, issues }) {
  const findings = [];
  for (const i of issues || []) {
    if (!i.open) continue;
    const age = daysBetween(now, i.created);
    if (age < MIN_AGE_DAYS) continue;

    const issueLinkCount = (i.issueLinks || []).length;
    const textMentions =
      (i.mentionsIssueKeys || []).filter((k) => k !== i.key).length +
      (i.mentionsPageUrls || []).length;
    const pageRefs = Math.max(0, Number(i.pageReferences) || 0);
    const twg = Math.max(0, Number(i.twgEdges) || 0);
    const degree = issueLinkCount + textMentions + pageRefs + twg;
    if (degree > 0) continue;

    const commentCount = (i.comments || []).length;
    let severity = i.issueType === 'epic' || HIGH_PRIORITIES.includes(i.priority) ? 'S1' : 'S2';
    let note = null;
    if (commentCount >= 3) {
      note = `Has ${commentCount} comments — some social context, severity downgraded.`;
      severity = downgradeSeverity(severity);
    }

    const orphanScore = (severity === 'S1' ? 4 : 2.5) * Math.min(1, age / 60 + 0.5);

    const evidence = buildEvidence({
      summary: `${i.key} (${i.issueType}, ${i.priority}) is open ${Math.round(age)} days with zero context edges.`,
      explanation: 'No issue links, no pages referencing it, no comment URLs: invisible to the graph of work. Someone decided this without context, or nobody can find it.',
      quotes: [quoteBlock({
        quote: i.summary || i.key,
        sourceKind: 'issue',
        sourceRef: i.key,
        sourceTitle: i.summary,
        sourceUrl: i.url,
        ts: i.created,
        section: 'summary',
      })],
      links: i.url ? [{ label: `Issue ${i.key}`, url: i.url }] : [],
      features: {
        context_degree: feature('context_degree', 0, null, 'issueLinks 0 · textMentions 0 · pageReferences 0 · twgEdges 0'),
        age_days: feature('age_days', Math.round(age), null, '≥ 7 required'),
        comment_count: feature('comment_count', commentCount, null, note || 'below social-context threshold (3)'),
      },
      extra: { detector: 'orphan', score: Number(orphanScore.toFixed(3)), note },
    });

    findings.push({
      type: 'orphan',
      severity,
      score: Number(orphanScore.toFixed(3)),
      scope: { scope_type: 'project', scope_id: i.projectKey || '' },
      subject: { kind: 'issue', ref: i.key, title: i.summary },
      anchor: 'no-context-edges',
      evidence,
      repair_hint: 'link_suggestions',
    });
  }
  return findings;
}

module.exports = { detectOrphans, MIN_AGE_DAYS };
