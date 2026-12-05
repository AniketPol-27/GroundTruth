'use strict';
/**
 * D5 — Owner Gaps (critical knowledge with no shepherd). Spec §D5. PURE.
 *
 * critical iff ANY: referenced by ≥3 open issues · labels ∈ {runbook, adr, decision,
 * onboarding, policy} · inbound links ≥ 5.
 * Owner signals (first match wins): explicit maintainer property → component lead →
 * last editor active within 90d → top contributor (90d).
 * Finding iff critical AND (no owner signal OR owner inactive > 90d).
 * Severity S2; S1 if also stale (staleness ≥ 0.65 passed in).
 */

const { CRITICAL_LABELS } = require('../domain/ramp');
const { buildEvidence, feature, quoteBlock } = require('./evidence');

const INACTIVE_DAYS = 90;
const OPEN_ISSUE_REFS = 3;
const INBOUND_CRITICAL = 5;

/**
 * @param {Object} input
 * @param {string} input.now
 * @param {Array<Object>} input.artifacts pages (or epics) with ownership context:
 *   {pageId, title, url, spaceId, labels[], inboundLinks, openIssueRefs, lastModified,
 *    lastEditor {ts, name, active}, maintainerProperty?, componentLead?,
 *    topContributor {name, ts}?, stalenessScore?}
 */
function detectOwnerGaps({ now, artifacts }) {
  const findings = [];
  for (const a of artifacts || []) {
    const labels = (a.labels || []).map((l) => String(l).toLowerCase());
    const openRefs = Math.max(0, Number(a.openIssueRefs) || 0);
    const inbound = Math.max(0, Number(a.inboundLinks) || 0);
    const labelCritical = labels.some((l) => CRITICAL_LABELS.includes(l));

    const critical = openRefs >= OPEN_ISSUE_REFS || labelCritical || inbound >= INBOUND_CRITICAL;
    if (!critical) continue;

    // Owner resolution — first signal wins.
    let owner = null;
    let ownerBasis = null;
    let ownerLastActiveTs = null;
    if (a.maintainerProperty) {
      owner = a.maintainerProperty; ownerBasis = 'maintainer property';
      ownerLastActiveTs = a.lastEditor && a.lastEditor.ts ? a.lastEditor.ts : null;
    } else if (a.componentLead) {
      owner = a.componentLead; ownerBasis = 'component lead';
      ownerLastActiveTs = a.lastEditor && a.lastEditor.ts ? a.lastEditor.ts : null;
    } else if (a.lastEditor && a.lastEditor.ts) {
      owner = a.lastEditor.name; ownerBasis = 'last editor';
      ownerLastActiveTs = a.lastEditor.ts;
    } else if (a.topContributor && a.topContributor.name) {
      owner = a.topContributor.name; ownerBasis = 'top contributor (90d)';
      ownerLastActiveTs = a.topContributor.ts || null;
    }

    const ownerInactiveDays = ownerLastActiveTs
      ? (now - new Date(ownerLastActiveTs)) / 86400000
      : null;
    const ownerInactive = Boolean(owner) && (
      ownerBasis.startsWith('top contributor') ||
      (ownerInactiveDays !== null && ownerInactiveDays > INACTIVE_DAYS)
    );
    const gap = !owner || ownerInactive;
    const lastTouchDays = a.lastEditor && a.lastEditor.ts
      ? (now - new Date(a.lastEditor.ts)) / 86400000
      : null;

    if (!gap) continue;

    const alsoStale = Number(a.stalenessScore) >= 0.65;
    const severity = alsoStale ? 'S1' : 'S2';

    const evidence = buildEvidence({
      summary: `"${a.title}" is critical (refs ${openRefs} open issues, inbound links ${inbound}, labels: ${labels.join(', ') || 'none'}) but ${owner ? `its owner (${owner}) has been inactive` : 'has no identifiable maintainer'}.`,
      explanation: owner
        ? `Critical knowledge with an inactive shepherd (${ownerBasis}; last editor activity ${Math.round(lastTouchDays)} days ago).`
        : 'Critical knowledge with no maintainer signal: no property, no component lead, no recent editor, no top contributor.',
      quotes: [quoteBlock({
        quote: a.lastModified ? `Last edited ${Math.round(lastTouchDays)} days ago${a.lastEditor && a.lastEditor.name ? ` by ${a.lastEditor.name}` : ''}` : a.title,
        sourceKind: 'page',
        sourceRef: a.pageId,
        sourceTitle: a.title,
        sourceUrl: a.url,
        ts: a.lastModified,
        section: 'ownership metadata',
      })],
      links: a.url ? [{ label: `Page ${a.title}`, url: a.url }] : [],
      features: {
        criticality: feature('criticality', `openRefs=${openRefs}, inbound=${inbound}, labels=${labelCritical}`, null, `thresholds: refs≥${OPEN_ISSUE_REFS} · inbound≥${INBOUND_CRITICAL} · critical label`),
        owner_basis: feature('owner_basis', ownerBasis || 'none', null, owner || 'no owner signal'),
        inactivity_days: feature('inactivity_days', lastTouchDays === null ? 'unknown' : Math.round(lastTouchDays), null, `inactive threshold ${INACTIVE_DAYS}d`),
      },
      extra: {
        detector: 'owner',
        owner: owner || null,
        owner_basis: ownerBasis || null,
        also_stale: alsoStale,
      },
    });

    findings.push({
      type: 'owner',
      severity,
      score: Math.min(1, openRefs / 10 + inbound / 10),
      scope: { scope_type: 'space', scope_id: a.spaceId || a.spaceKey || '' },
      subject: { kind: 'page', ref: String(a.pageId), title: a.title },
      anchor: String(a.lastModified || 'no-owner'),
      evidence,
      repair_hint: 'owner_proposal',
    });
  }
  return findings;
}

module.exports = { detectOwnerGaps, INACTIVE_DAYS, OPEN_ISSUE_REFS, INBOUND_CRITICAL };
