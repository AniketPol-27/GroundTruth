'use strict';
/**
 * Forge function entry points: Rovo action handlers (agent + MCP tools) and
 * scheduled trigger handlers. Thin — all logic lives in orchestrate/, persist/,
 * and the shared resolver services in resolvers/.
 */
const { runAuditForScope, getConfig } = require('./orchestrate/runAudit');
const { runDelta } = require('./orchestrate/delta');
const { getStore } = require('./persist/store');
const { getCanaryFlags } = require('./orchestrate/canary');
const { applyApprovedRepair, draftRepairForFinding } = require('./services/repairs');
const rovoInvoker = require('./adapters/rovoInvoker');
const { dedupHash } = require('./domain/dedupe');

/** Wrap an action handler with the uniform {ok, data|error, coverage} contract (spec §10.2). */
function action(name, fn) {
  return async (payload) => {
    try {
      const data = await fn(payload || {});
      return { ok: true, data };
    } catch (e) {
      console.error(`[GroundTruth] action ${name} failed:`, e && e.message);
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  };
}

function normScope({ scope_type, scope_id, project_key, space_id } = {}) {
  if (scope_type && scope_id) return { scopeType: scope_type, scopeId: scope_id };
  if (project_key) return { scopeType: 'project', scopeId: project_key };
  if (space_id) return { scopeType: 'space', scopeId: String(space_id) };
  return null;
}

// ── GET actions ───────────────────────────────────────────────────────────────────────

exports.actHealth = action('get-health-score', async ({ scope_type, scope_id, project_key, space_id } = {}) => {
  const store = await getStore();
  const scope = normScope({ scope_type, scope_id, project_key, space_id });
  if (!scope) throw new Error("Provide scope_type ('project'|'space') and scope_id, or a project_key/space_id.");
  const latest = await store.getLatestScore(scope.scopeType, scope.scopeId);
  const flags = await getCanaryFlags();
  if (!latest) {
    const cfg = await getConfig();
    return {
      message: 'No audit has run for this scope yet. Run "Audit now" from the Context Health panel; the nightly schedule will also cover it.',
      configured_scopes: cfg.scopes.length,
      canary: flags,
      may_be_incomplete: true,
    };
  }
  return {
    scope: scope.scopeType,
    scope_id: scope.scopeId,
    total: latest.total,
    subscores: latest.subscores,
    coverage_flag: latest.coverageFlag,
    ts: latest.ts,
    backend: store.backend,
    canary: flags,
    may_be_incomplete: latest.coverageFlag === 'low_data',
  };
});

exports.actFindings = action('list-findings', async ({ scope_type, scope_id, project_key, space_id, type, severity, status, limit } = {}) => {
  const store = await getStore();
  const scope = normScope({ scope_type, scope_id, project_key, space_id });
  const rows = await store.listFindings({
    scopeType: scope ? scope.scopeType : undefined,
    scopeId: scope ? scope.scopeId : undefined,
    type, severity, status,
    limit: Math.min(Number(limit) || 20, 50),
  });
  return {
    count: rows.length,
    findings: rows.map((f) => ({
      gt_key: f.gtKey,
      type: f.type,
      severity: f.severity,
      score: f.score,
      subject: `${f.subjectKind}:${f.subjectRef} ${f.subjectTitle || ''}`.trim(),
      status: f.status,
      summary: f.evidence && f.evidence.summary,
      first_seen: f.firstSeenTs,
    })),
  };
});

exports.actEvidence = action('get-finding-evidence', async ({ gt_key } = {}) => {
  if (!gt_key) throw new Error('gt_key is required, e.g. GT-000007');
  const store = await getStore();
  const f = await store.getFinding(gt_key);
  if (!f) throw new Error(`Finding ${gt_key} not found (it may be resolved or dismissed).`);
  return {
    gt_key: f.gtKey,
    type: f.type,
    severity: f.severity,
    status: f.status,
    scope: { type: f.scopeType, id: f.scopeId },
    subject: f.subjectRef,
    evidence: f.evidence,
    source_urls: (f.evidence && f.evidence.links) || [],
  };
});

exports.actStale = action('staleness-report', async ({ space_id, min_score } = {}) => {
  const store = await getStore();
  const rows = await store.listFindings({ scopeType: 'space', scopeId: space_id ? String(space_id) : undefined, type: 'staleness', limit: 20 });
  const min = Number(min_score) || 0;
  const filtered = rows.filter((f) => (f.score || 0) >= min);
  return {
    count: filtered.length,
    stale_pages: filtered.map((f) => ({
      gt_key: f.gtKey,
      page: f.subjectTitle,
      score: f.score,
      last_edited: f.evidence && f.evidence.timeline && f.evidence.timeline.last_modified,
      linked_issues_resolved_after: f.evidence && f.evidence.timeline && f.evidence.timeline.linked_issues_resolved_after
        ? f.evidence.timeline.linked_issues_resolved_after.length : null,
      summary: f.evidence && f.evidence.summary,
    })),
  };
});

exports.actContra = action('find-contradictions', async ({ scope_type, scope_id, project_key, space_id, query } = {}) => {
  const store = await getStore();
  const scope = normScope({ scope_type, scope_id, project_key, space_id });
  let rows = await store.listFindings({
    scopeType: scope ? scope.scopeType : undefined,
    scopeId: scope ? scope.scopeId : undefined,
    type: 'contradiction',
    limit: 20,
  });
  if (query) {
    const q = String(query).toLowerCase();
    rows = rows.filter((f) => JSON.stringify(f.evidence.quotes || []).toLowerCase().includes(q) ||
      (f.evidence.summary || '').toLowerCase().includes(q));
  }
  return {
    count: rows.length,
    contradictions: rows.map((f) => ({
      gt_key: f.gtKey,
      quotes: (f.evidence.quotes || []).map((q) => ({ quote: q.quote, source: q.source_title, ts: q.ts, url: q.source_url })),
      winner: f.evidence.precedence && f.evidence.precedence.winner,
      judged: f.evidence.judged,
      confidence: f.evidence.features && f.evidence.features.confidence && f.evidence.features.confidence.value,
      summary: f.evidence.summary,
    })),
  };
});

exports.actOrphan = action('orphan-work', async ({ project_key } = {}) => {
  const store = await getStore();
  const rows = await store.listFindings({ scopeType: 'project', scopeId: project_key, type: 'orphan', limit: 25 });
  return {
    count: rows.length,
    orphans: rows.map((f) => ({
      gt_key: f.gtKey,
      issue: f.subjectRef,
      severity: f.severity,
      summary: f.evidence && f.evidence.summary,
      note: f.evidence && f.evidence.note,
    })),
  };
});

// ── CREATE / UPDATE actions (repair proposals + status; human-confirmed, spec P2) ─────

exports.actSuggest = action('suggest-context-links', async ({ gt_key } = {}) => {
  if (!gt_key) throw new Error('gt_key is required');
  return draftRepairForFinding(gt_key, 'link_suggestions');
});

exports.actRepair = action('create-repair-proposal', async ({ gt_key, kind } = {}) => {
  if (!gt_key) throw new Error('gt_key is required');
  return draftRepairForFinding(gt_key, kind || undefined);
});

exports.actStatus = action('update-finding-status', async ({ gt_key, status } = {}) => {
  if (!gt_key || !status) throw new Error('gt_key and status are required (open|acknowledged|resolved|false_positive)');
  if (!['open', 'acknowledged', 'resolved', 'false_positive'].includes(status)) {
    throw new Error(`Invalid status "${status}". Use open|acknowledged|resolved|false_positive.`);
  }
  const store = await getStore();
  const updated = await store.setFindingStatus(gt_key, status, 'rovo-agent', new Date().toISOString());
  return { gt_key, status: updated ? updated.status : status };
});

// ── Scheduled triggers ────────────────────────────────────────────────────────────────

exports.runAuditTrigger = async (event) => {
  const cfg = await getConfig();
  const results = [];
  for (const s of cfg.scopes) {
    try {
      const res = await runAuditForScope({
        scopeType: s.type,
        scopeId: s.id,
        trigger: event && event.__trigger ? 'scheduled' : 'scheduled',
      });
      results.push({ scope: s, ok: true, runId: res.runId, kept: res.counts.kept });
    } catch (e) {
      console.error('[GroundTruth] scheduled audit failed for scope', s, e && e.message);
      results.push({ scope: s, ok: false, error: e && e.message });
    }
  }
  return { ok: true, results };
};

exports.runDeltaTrigger = async () => runDelta();

// Shared for tests/resolvers
exports.normScope = normScope;
exports.dedupHash = dedupHash;
exports.rovoInvoker = rovoInvoker;
exports.applyApprovedRepair = applyApprovedRepair;
