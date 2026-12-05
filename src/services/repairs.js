'use strict';
/**
 * Repair services (spec F4, principle P2): proposals only — application happens
 * exclusively through applyApprovedRepair() after a human approves in the UI, executed
 * asUser() (the approver's identity, never the app silently).
 */
const { getStore } = require('../persist/store');
const jiraClient = require('../adapters/jiraClient');
const confClient = require('../adapters/confClient');
const rovoInvoker = require('../adapters/rovoInvoker');

/** ADF paragraph builder for comments. */
function adfParagraph(text) {
  return {
    type: 'doc',
    version: 1,
    content: [{
      type: 'paragraph',
      content: [{ type: 'text', text }],
    }],
  };
}

const NATURAL_REPAIR = {
  staleness: 'draft_update',
  orphan: 'link_suggestions',
  duplicate: 'merge_plan',
  owner: 'owner_proposal',
  contradiction: 'supersede_note',
};

/** Deterministic (no-model) repair drafts — always available. */
function deterministicDraft(finding, kind) {
  const ev = finding.evidence || {};
  switch (kind) {
    case 'draft_update':
      return {
        draft_markdown: `> **GroundTruth proposal (GT ${finding.gtKey})** — this section may be outdated.\n>\n> ${ev.summary}\n>\n> Suggested action: review against the linked resolved issues listed in the finding evidence, then update the page.`,
        rationale: 'Staleness evidence attached; replacement text needs the page owner\'s input.',
        assumptions: [],
      };
    case 'link_suggestions':
      return {
        suggestions: (ev.links || []).map((l) => ({ ref: l.label, url: l.url, rationale: 'Referenced in the finding evidence; link it to close the context gap.', confidence: 0.6 })),
        rationale: 'Orphan issue: ranked neighbours from the audit evidence.',
        assumptions: [],
      };
    case 'merge_plan':
      return {
        plan: {
          canonical: ev.canonical ? ev.canonical.title : null,
          steps: (ev.members || [])
            .filter((m) => !ev.canonical || m.ref !== ev.canonical.ref)
            .map((m) => `Merge or redirect "${m.title}" into "${ev.canonical ? ev.canonical.title : 'canonical page'}", then add a summary stub.`),
        },
        rationale: 'Duplicate cluster: keep the highest-reach page as source of truth.',
        assumptions: [],
      };
    case 'owner_proposal':
      return {
        candidates: [ev.owner_basis ? { basis: ev.owner_basis, owner: ev.owner } : { basis: 'none found', owner: null }],
        rationale: 'Critical artifact with no active maintainer.',
        assumptions: [],
      };
    case 'supersede_note':
    default: {
      const winnerTitle = ev.precedence && ev.precedence.winner && ev.precedence.winner.title;
      const quoteExcerpt = ev.winning_quote ? String(ev.winning_quote).slice(0, 160) : '';
      return {
        note: winnerTitle
          ? `Superseded: "${winnerTitle}" contradicts this statement (${finding.gtKey}).${quoteExcerpt ? ` Winning source says: "${quoteExcerpt}"` : ''}`
          : `Superseded by a newer source (${finding.gtKey}).`,
        rationale: 'Losing side of a contradiction gets a visible supersede banner.',
        assumptions: [],
      };
    }
  }
}

/** Create a repair proposal for a finding (UI "Draft repair" + Rovo create-repair-proposal). */
async function draftRepairForFinding(gtKeyIn, kindIn) {
  const store = await getStore();
  const finding = await store.getFinding(gtKeyIn);
  if (!finding) throw new Error(`Finding ${gtKeyIn} not found.`);
  const kind = kindIn && NATURAL_REPAIR[finding.type] ? kindIn : (NATURAL_REPAIR[finding.type] || 'draft_update');

  let payload;
  try {
    if (kind === 'draft_update' || kind === 'supersede_note' || kind === 'link_suggestions') {
      if (await rovoInvoker.isLlmEnabled()) {
        payload = kind === 'link_suggestions'
          ? await rovoInvoker.suggestLinks({ key: finding.subjectRef, summary: finding.subjectTitle }, finding.evidence.links || [])
          : await rovoInvoker.draftRepair({ type: finding.type, severity: finding.severity, evidence: finding.evidence });
      }
    }
  } catch (e) {
    // budget/exhausted/not-enabled → deterministic fallback below
  }
  if (!payload) payload = deterministicDraft(finding, kind);

  const rec = await store.insertRepair({
    findingGtKey: gtKeyIn,
    kind,
    payload,
    createdBy: 'groundtruth',
    nowIso: new Date().toISOString(),
  });
  return { ok: true, repair: { id: rec.id, status: rec.status, kind, gt_key: gtKeyIn }, payload, proposal_only: true };
}

/** Execute an APPROVED repair (asUser = the approver). Non-destructive comment/post only. */
async function applyApprovedRepair(repairId, finding, payload, kind) {
  const text = payloadText(payload, finding, kind);
  if (kind === 'supersede_note' || kind === 'draft_update' || kind === 'merge_plan' || kind === 'owner_proposal') {
    const pageId = finding.subjectKind === 'page'
      ? finding.subjectRef
      : (finding.evidence && finding.evidence.precedence && finding.evidence.precedence.loser && finding.evidence.precedence.loser.ref) || finding.subjectRef;
    if (finding.scopeType === 'space' || finding.type === 'contradiction') {
      await confClient.addPageComment(pageId, text);
      return { applied: 'confluence-comment', target: pageId };
    }
    await jiraClient.addComment(finding.subjectRef, adfParagraph(text));
    return { applied: 'jira-comment', target: finding.subjectRef };
  }
  if (kind === 'link_suggestions') {
    const links = payload.suggestions || [];
    const primary = links[0] && links[0].ref;
    if (primary && /^[A-Z][A-Z0-9]+-\d+$/.test(primary)) {
      await jiraClient.addComment(finding.subjectRef, adfParagraph(`GroundTruth link suggestion (approved): related issue ${primary} — ${links[0].rationale || ''}`));
      return { applied: 'jira-comment', target: finding.subjectRef };
    }
    await jiraClient.addComment(finding.subjectRef, adfParagraph(text));
    return { applied: 'jira-comment', target: finding.subjectRef };
  }
  throw new Error(`Unknown repair kind ${kind}`);
}

function payloadText(payload, finding, kind) {
  if (payload && payload.draft_markdown) return payload.draft_markdown;
  if (payload && payload.note) return payload.note;
  if (payload && payload.plan) return `Merge plan: ${payload.plan.steps.join(' ')}`;
  if (payload && payload.suggestions) return payload.suggestions.map((s) => `- ${s.ref}: ${s.rationale}`).join('\n');
  if (payload && payload.candidates) return `Owner proposal: ${payload.candidates.map((c) => c.owner || c.basis).join(', ')}`;
  return deterministicDraft(finding, kind).draft_markdown || 'GroundTruth repair proposal';
}

module.exports = { draftRepairForFinding, applyApprovedRepair, deterministicDraft, adfParagraph };
