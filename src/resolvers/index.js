'use strict';
/**
 * UI Kit resolver (one shared resolver for project page, issue panel, macro).
 * All dashboard reads/writes flow through here; every response carries an honest
 * `meta` block (storage backend, canary flags, coverage) for the UI chips.
 */
import resolverPkg from '@forge/resolver';
import kvsPkg from '@forge/kvs';
import storePkg from '../persist/store.js';
import canaryPkg from '../orchestrate/canary.js';
import runAuditPkg from '../orchestrate/runAudit.js';
import repairsPkg from '../services/repairs.js';
import confClient from '../adapters/confClient.js';

// ESM→CJS interop: default import = module.exports; unwrap `.default` when present.
const Resolver = resolverPkg.default || resolverPkg;
const kvs = kvsPkg.default || kvsPkg.kvs || kvsPkg;
const { getStore } = storePkg;
const { getCanaryFlags } = canaryPkg;
const { runAuditForScope, getConfig } = runAuditPkg;
const { draftRepairForFinding, applyApprovedRepair } = repairsPkg;

const resolver = new Resolver();

function severityRank(s) {
  return { S1: 0, S2: 1, S3: 2, S4: 3 }[s] ?? 9;
}

async function meta(store) {
  const flags = await getCanaryFlags();
  return { backend: store.backend, canary: { ...flags, sql: store.backend === 'sql' }, ts: new Date().toISOString() };
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return `"${s.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

resolver.define('getDashboard', async ({ payload }) => {
  const store = await getStore();
  const { scopeType, scopeId } = payload || {};
  const latest = await store.getLatestScore(scopeType, scopeId);
  const history = await store.listScoreHistory(scopeType, scopeId, 14);
  const findings = await store.listFindings({ scopeType, scopeId, limit: 200 });
  const top = findings
    .slice()
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || (b.score || 0) - (a.score || 0))
    .slice(0, 5);
  const counts = { bySeverity: { S1: 0, S2: 0, S3: 0, S4: 0 }, byType: {} };
  for (const f of findings) {
    if (counts.bySeverity[f.severity] !== undefined) counts.bySeverity[f.severity] += 1;
    counts.byType[f.type] = (counts.byType[f.type] || 0) + 1;
  }
  const cfg = await getConfig();
  return {
    meta: await meta(store),
    scopeType,
    scopeId,
    score: latest,
    history,
    counts,
    topFindings: top.map(summarize),
    configuredScopes: cfg.scopes,
  };
});

resolver.define('getFindings', async ({ payload }) => {
  const store = await getStore();
  const { scopeType, scopeId, type, severity, status, limit = 100 } = payload || {};
  const rows = await store.listFindings({ scopeType, scopeId, type, severity, status, limit });
  return { meta: await meta(store), findings: rows.map(summarize) };
});

resolver.define('getFinding', async ({ payload }) => {
  const store = await getStore();
  const f = await store.getFinding(payload && payload.gtKey);
  if (!f) return { meta: await meta(store), finding: null };
  const repairs = await store.listRepairs(f.gtKey);
  return { meta: await meta(store), finding: f, repairs };
});

resolver.define('runAuditNow', async ({ payload }) => {
  const { scopeType, scopeId } = payload || {};
  const res = await runAuditForScope({ scopeType, scopeId, trigger: 'manual' });
  return res;
});

resolver.define('setFindingStatus', async ({ payload }) => {
  const store = await getStore();
  const { gtKey, status, actor } = payload || {};
  const updated = await store.setFindingStatus(gtKey, status, actor || 'user', new Date().toISOString());
  return { meta: await meta(store), finding: updated };
});

resolver.define('draftRepair', async ({ payload }) => {
  const { gtKey, kind } = payload || {};
  return draftRepairForFinding(gtKey, kind);
});

resolver.define('approveRepair', async ({ payload }) => {
  const store = await getStore();
  const { repairId, actor } = payload || {};
  const findingGtKey = payload && payload.gtKey;
  const finding = findingGtKey ? await store.getFinding(findingGtKey) : null;
  if (!finding) throw new Error('Finding not found for this repair');
  // The repair row's payload is re-read from the store listing (idempotent apply).
  const repairs = await store.listRepairs(findingGtKey);
  const rec = repairs.find((r) => Number(r.id) === Number(repairId)) || repairs[0];
  if (!rec) throw new Error('Repair not found');
  const applied = await applyApprovedRepair(rec.id, finding, rec.payload, rec.kind);
  await store.updateRepair(rec.id, { status: 'applied', appliedBy: actor || 'user', nowIso: new Date().toISOString() });
  await store.setFindingStatus(findingGtKey, 'resolved', actor || 'user', new Date().toISOString());
  return { meta: await meta(store), applied, repair: { id: rec.id, status: 'applied' } };
});

resolver.define('dismissRepair', async ({ payload }) => {
  const store = await getStore();
  const { repairId, gtKey } = payload || {};
  const repairs = gtKey ? await store.listRepairs(gtKey) : [];
  const rec = repairs.find((r) => Number(r.id) === Number(repairId)) || repairs[0];
  if (rec) await store.updateRepair(rec.id, { status: 'dismissed', nowIso: new Date().toISOString() });
  return { ok: true };
});

resolver.define('getConfig', async () => {
  const store = await getStore();
  const cfg = await getConfig();
  const llmRaw = await kvs.get('cfg:llm');
  let llm = { enabled: false };
  try { llm = llmRaw ? (typeof llmRaw === 'string' ? JSON.parse(llmRaw) : llmRaw) : { enabled: false }; } catch (e) { /* default */ }
  return { meta: await meta(store), scopes: cfg.scopes, detectors: cfg.detectors, llm };
});

resolver.define('setConfig', async ({ payload }) => {
  const store = await getStore();
  const { scopes, detectors } = payload || {};
  if (Array.isArray(scopes)) await kvs.set('cfg:scopes', JSON.stringify(scopes));
  if (detectors) await kvs.set('cfg:detectors', JSON.stringify(detectors));
  const cfg = await getConfig();
  return { meta: await meta(store), scopes: cfg.scopes, detectors: cfg.detectors };
});

resolver.define('getBenchmark', async () => {
  const store = await getStore();
  const cases = await store.listBenchmarkCases();
  const findings = await store.listFindings({ limit: 300, status: 'ALL' });
  const measured = cases.map((c) => {
    const exp = c.expected || {};
    const match = findings.find((f) => (exp.subject_refs || []).some((ref) => (f.subjectRef || '').includes(ref)) &&
      (!exp.type || f.type === exp.type) &&
      (!exp.severity || f.severity === exp.severity));
    return {
      seedKey: c.seedKey,
      expectedType: exp.type || null,
      expectedSeverity: exp.severity || null,
      detected: Boolean(match),
      gtKey: match ? match.gtKey : null,
    };
  });
  const detected = measured.filter((m) => m.detected).length;
  return {
    meta: await meta(store),
    cases: measured,
    summary: {
      registered: cases.length,
      detected,
      recall: cases.length ? Number((detected / cases.length).toFixed(2)) : null,
    },
  };
});

resolver.define('getIssueContext', async ({ payload }) => {
  const store = await getStore();
  const issueKey = payload && payload.issueKey;
  if (!issueKey) return { meta: await meta(store), pagesReferencing: 0, related: [] };
  let pagesReferencing = 0;
  try {
    pagesReferencing = await confClient.countPagesReferencing(issueKey);
  } catch (e) { /* REST/CQL unavailable → 0, UI notes degradation */ }
  const all = await store.listFindings({ limit: 300, status: 'ALL' });
  const needle = String(issueKey).toLowerCase();
  const related = all
    .filter((f) => (f.subjectRef || '').toLowerCase().includes(needle) ||
      JSON.stringify(f.evidence && f.evidence.quotes || []).toLowerCase().includes(needle))
    .slice(0, 10);
  return { meta: await meta(store), issueKey, pagesReferencing, related: related.map(summarize) };
});

resolver.define('exportCsv', async ({ payload }) => {
  const store = await getStore();
  const { scopeType, scopeId, status } = payload || {};
  const rows = await store.listFindings({ scopeType, scopeId, status: status || 'ALL', limit: 500 });
  const header = 'gt_key,type,severity,score,subject_kind,subject_ref,subject_title,status,first_seen,summary';
  const lines = rows.map((f) => [
    f.gtKey, f.type, f.severity, f.score, f.subjectKind, f.subjectRef, f.subjectTitle,
    f.status, f.firstSeenTs, f.evidence && f.evidence.summary,
  ].map(csvEscape).join(','));
  return { meta: await meta(store), csv: [header, ...lines].join('\n'), count: rows.length };
});

function summarize(f) {
  return {
    gtKey: f.gtKey,
    type: f.type,
    severity: f.severity,
    score: f.score,
    status: f.status,
    subjectKind: f.subjectKind,
    subjectRef: f.subjectRef,
    subjectTitle: f.subjectTitle,
    summary: f.evidence && f.evidence.summary,
    firstSeenTs: f.firstSeenTs,
    lastSeenTs: f.lastSeenTs,
  };
}

export const handler = resolver.getDefinitions();
