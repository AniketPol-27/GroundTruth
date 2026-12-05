'use strict';
/**
 * D1 — Staleness Drift (page vs. reality). Spec §D1. PURE.
 *
 * staleness(p) = clamp01(0.45·ramp(age_days,30,180)
 *                     + 0.40·ramp(post_edit_churn,2,12)
 *                     + 0.15·ramp(churn_gap_days,14,90)) × criticality_boost
 * criticality_boost = 1.0 + 0.05·min(inbound_links, 6)      (cap 1.30)
 * Finding iff staleness ≥ 0.65. Severity S2 base; S1 if page has a critical label
 * (runbook/adr/decision/onboarding) or is referenced by open High/Highest issues.
 */

const { ramp, clamp01, CRITICAL_LABELS } = require('../domain/ramp');
const { buildEvidence, feature, quoteBlock } = require('./evidence');

const THRESHOLD = 0.65;

/**
 * @param {Object} input
 * @param {string} input.now ISO now
 * @param {Array<Object>} input.pages each: {pageId, title, spaceId, spaceKey, lastModified,
 *   version, labels[], text, url, inboundLinks, issues[]}  where issues[]: {key, url,
 *   resolvedAt|null, open, priority}
 * @returns {Array<Object>} findings (raw; caller persists)
 */
function detectStaleness({ now, pages }) {
  const findings = [];
  for (const p of pages || []) {
    const linked = (p.issues || []).filter(Boolean);
    if (linked.length === 0) continue; // candidate generation needs ≥1 linked issue

    const ageDays = Math.max(0, (new Date(now) - new Date(p.lastModified)) / 86400000);
    const resolvedAfter = linked
      .filter((i) => i.resolvedAt && new Date(i.resolvedAt) > new Date(p.lastModified))
      .sort((a, b) => new Date(b.resolvedAt) - new Date(a.resolvedAt));
    const postEditChurn = resolvedAfter.length;
    // churn_gap_days = max(resolvedAt) − lastModified, positive part only
    const churnGapDays = postEditChurn > 0
      ? Math.max(0, (new Date(resolvedAfter[0].resolvedAt) - new Date(p.lastModified)) / 86400000)
      : 0;

    if (postEditChurn === 0) continue; // no-churn page never fires (spec unit test)

    const inbound = Math.max(0, Number(p.inboundLinks) || 0);
    const boost = Math.min(1.30, 1.0 + 0.05 * Math.min(inbound, 6));

    const rAge = ramp(ageDays, 30, 180);
    const rChurn = ramp(postEditChurn, 2, 12);
    const rGap = ramp(churnGapDays, 14, 90);
    const score = clamp01((0.45 * rAge + 0.40 * rChurn + 0.15 * rGap) * boost);

    if (score < THRESHOLD) continue;

    const labels = (p.labels || []).map((l) => String(l).toLowerCase());
    const criticalLabel = labels.some((l) => CRITICAL_LABELS.includes(l));
    const referencedByHighOpen = linked.some(
      (i) => i.open && ['Highest', 'High'].includes(i.priority),
    );
    const severity = criticalLabel || referencedByHighOpen ? 'S1' : 'S2';

    const newest = resolvedAfter[0];
    const evidence = buildEvidence({
      summary: `"${p.title}" was last edited ${Math.round(ageDays)} days ago; ${postEditChurn} linked issues resolved since.`,
      explanation: 'The work this page describes moved on after the page was last edited. The page no longer reflects shipped reality.',
      quotes: [quoteBlock({
        quote: (p.text || '').slice(0, 280),
        sourceKind: 'page',
        sourceRef: p.pageId,
        sourceTitle: p.title,
        sourceUrl: p.url,
        ts: p.lastModified,
        section: 'page body (excerpt)',
      })],
      links: [
        ...(p.url ? [{ label: `Page ${p.title}`, url: p.url }] : []),
        ...(newest && newest.url ? [{ label: `Newest linked resolved issue ${newest.key}`, url: newest.url }] : []),
      ],
      features: {
        age_days: feature('age_days', Math.round(ageDays), 0.45 * rAge, 'ramp(age_days, 30, 180)'),
        post_edit_churn: feature('post_edit_churn', postEditChurn, 0.40 * rChurn, 'ramp(churn, 2, 12)'),
        churn_gap_days: feature('churn_gap_days', Math.round(churnGapDays), 0.15 * rGap, 'ramp(gap, 14, 90)'),
        criticality_boost: feature('criticality_boost', Number(boost.toFixed(2)), null, `1.0 + 0.05·min(inbound_links=${inbound}, 6), cap 1.30`),
      },
      extra: {
        detector: 'staleness',
        score: Number(score.toFixed(3)),
        threshold: THRESHOLD,
        timeline: {
          last_modified: p.lastModified,
          linked_issues_resolved_after: resolvedAfter.map((i) => ({ key: i.key, resolvedAt: i.resolvedAt, url: i.url })),
        },
        labels,
      },
    });

    findings.push({
      type: 'staleness',
      severity,
      score: Number(score.toFixed(3)),
      scope: { scope_type: 'space', scope_id: p.spaceId || p.spaceKey || '' },
      subject: { kind: 'page', ref: String(p.pageId), title: p.title },
      anchor: String(p.lastModified), // dedupe anchor: version-invariant identity per spec §7
      evidence,
      repair_hint: 'draft_update',
    });
  }
  return findings;
}

module.exports = { detectStaleness, THRESHOLD };
