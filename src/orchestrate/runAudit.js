'use strict';
/**
 * Audit orchestration (spec §6 "Nightly audit" path + FLOW D7 chunking).
 *
 * One invocation processes a BOUNDED artifact set per scope and persists everything
 * (findings upsert by dedup_hash → idempotent; score → history; run row → observability).
 *
 * Scope semantics:
 *  - space  audit: pages + issues mentioned in page bodies → D1 D2 D4 D5 (+D3 for mentioned issues)
 *  - project audit: issues + epic/comment sources            → D3 D2 D5
 * Coverage records what was audited; the UI shows it honestly.
 */

const confClient = require('../adapters/confClient');
const jiraClient = require('../adapters/jiraClient');
const twgClient = require('../adapters/twgClient');
const rovoInvoker = require('../adapters/rovoInvoker');
const { createBudget } = require('./budgets');
const { getStore } = require('../persist/store');
const { dedupHash } = require('../domain/dedupe');
const { toText, headings: adfHeadings } = require('../domain/adf');
const { detectStaleness } = require('../detectors/staleness');
const { detectOrphans } = require('../detectors/orphan');
const { detectDuplicates } = require('../detectors/duplicates');
const { detectOwnerGaps } = require('../detectors/ownerGap');
const { detectContradictions, extractHeuristicClaims } = require('../detectors/contradiction');
const { computeHealthScore } = require('../detectors/healthScore');
const { kvs } = require('@forge/kvs');

const DEFAULTS = { maxPages: 60, maxIssues: 120, contradictionSources: 40 };
const ISSUE_KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;

/** KVS read that never throws outside a Forge runtime (config defaults apply instead). */
async function safeGet(key) {
  try {
    const raw = await kvs.get(key);
    return raw === undefined ? null : raw;
  } catch (e) {
    return null;
  }
}

async function getConfig() {
  const raw = await safeGet('cfg:scopes');
  let scopes = [];
  if (raw) {
    try { scopes = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { scopes = []; }
  }
  const detectorsRaw = await safeGet('cfg:detectors');
  let detectors = { staleness: true, contradiction: true, orphan: true, duplicate: true, owner: true };
  if (detectorsRaw) {
    try { detectors = { ...detectors, ...(typeof detectorsRaw === 'string' ? JSON.parse(detectorsRaw) : detectorsRaw) }; } catch (e) { /* defaults */ }
  }
  return { scopes, detectors, limits: DEFAULTS };
}

/** Build model-backed judge/extractors only when the LLM canary passes (FLOW D5). */
async function buildModelFns(budget) {
  const enabled = await rovoInvoker.isLlmEnabled();
  if (!enabled) return { extractClaims: undefined, judgeContradiction: undefined, judgeDuplicate: undefined, budget };
  return {
    extractClaims: async (src) => {
      if (!budget.trySpend('extractClaims')) throw new Error('budget:extractClaims');
      return rovoInvoker.extractClaims(src);
    },
    judgeContradiction: async (a, b) => {
      if (!budget.trySpend('judgeContradiction')) throw new Error('budget:judgeContradiction');
      return rovoInvoker.judgeContradiction(a, b);
    },
    judgeDuplicate: async (pa, pb, pairMeta) => {
      if (!budget.trySpend('judgeDuplicate')) throw new Error('budget:judgeDuplicate');
      return rovoInvoker.judgeDuplicate(pa, pb);
    },
    budget,
  };
}

async function auditSpace(spaceId, { limits, detectors, modelFns, now }) {
  const coverage = { pages_total: 0, pages_read: 0, issues_fetched: 0, notes: [] };
  const pagesRaw = await confClient.listPages(spaceId, { limit: limits.maxPages });
  coverage.pages_total = pagesRaw.length;
  const pages = [];
  for (const raw of pagesRaw) {
    const p = confClient.normalizePage(raw);
    p.text = toText(p.bodyAdf);
    p.headings = adfHeadings(p.bodyAdf).map((h) => h.text);
    try { p.labels = await confClient.fetchLabels(p.pageId); } catch (e) { p.labels = []; }
    try { p.inboundLinks = await confClient.countInboundLinks(p.pageId); } catch (e) { p.inboundLinks = 0; }
    pages.push(p);
  }
  coverage.pages_read = pages.length;

  // Issues mentioned by pages (staleness churn + orphan check for mentioned issues)
  const mentionedKeys = [...new Set(pages.flatMap((p) => p.text.match(ISSUE_KEY_RE) || []))].slice(0, limits.maxIssues);
  let issues = [];
  if (mentionedKeys.length) {
    try {
      const raw = await jiraClient.searchIssues(`key in (${mentionedKeys.join(',')})`, { maxResults: 50, maxPages: 3 });
      issues = raw.map(jiraClient.normalizeIssue);
      coverage.issues_fetched = issues.length;
    } catch (e) {
      coverage.notes.push(`issue fetch failed: ${e.message}`);
    }
  }
  // reverse references (page → issue) for orphan detection, bounded
  for (const i of issues.slice(0, 30)) {
    try { i.pageReferences = await confClient.countPagesReferencing(i.key); } catch (e) { i.pageReferences = 0; }
    const edges = await twgClient.graphEdgesForIssue(i.key);
    if (edges) i.twgEdges = (edges.issueToPages || []).length + (edges.issueToIssues || []).length;
  }

  // contradiction corpus: decision-labelled + most recently edited pages (spec D2 step 2)
  const corpus = [...pages]
    .sort((a, b) => {
      const crit = (x) => (['decision', 'adr', 'runbook', 'architecture'].some((l) => (x.labels || []).includes(l)) ? 1 : 0);
      return crit(b) - crit(a) || new Date(b.lastModified) - new Date(a.lastModified);
    })
    .slice(0, limits.contradictionSources)
    .map((p) => ({
      source_kind: 'page', source_ref: p.pageId, title: p.title, text: p.text, url: p.url,
      ts: p.lastModified, labels: p.labels, inboundLinks: p.inboundLinks, scope_type: 'space', scope_id: spaceId,
    }));

  return { pages, issues, corpus, coverage };
}

async function auditProject(projectKey, { limits, detectors, modelFns, now }) {
  const coverage = { issues_total: 0, issues_read: 0, epics_read: 0, notes: [] };
  const issues = await jiraClient.listProjectIssues(projectKey, {});
  coverage.issues_total = issues.length;
  const bounded = issues.slice(0, limits.maxIssues);
  coverage.issues_read = bounded.length;

  for (const i of bounded.slice(0, 30)) {
    try { i.pageReferences = await confClient.countPagesReferencing(i.key); } catch (e) { i.pageReferences = 0; }
    const edges = await twgClient.graphEdgesForIssue(i.key);
    if (edges) i.twgEdges = (edges.issueToPages || []).length + (edges.issueToIssues || []).length;
  }

  // contradiction corpus: epic descriptions + decision-ish comments (spec D2 corpus)
  const epics = bounded.filter((i) => i.isEpic).slice(0, limits.contradictionSources);
  coverage.epics_read = epics.length;
  const corpus = epics.map((i) => ({
    source_kind: 'issue', source_ref: i.key, title: `${i.key} ${i.summary}`,
    text: [i.description, ...i.comments.map((c) => c.body)].map((t) => toText(t)).join('\n'),
    url: i.url, ts: i.updated, labels: [], inboundLinks: 0, scope_type: 'project', scope_id: projectKey,
  }));

  return { pages: [], issues: bounded, corpus, coverage };
}

/**
 * Run a full audit for one scope.
 * @param {Object} opts
 * @param {string} opts.scopeType 'space' | 'project'
 * @param {string} opts.scopeId
 * @param {Object} [opts.limits] chunk limits
 * @param {string} [opts.trigger] manual|scheduled|nightly-full|hourly-delta
 * @param {Function} [opts.dataProvider] async () => ({pages, issues, corpus, coverage})
 *   — injection seam for the benchmark harness (runs the REAL pipeline over fixture
 *   data with zero Forge calls). Production uses the adapter-based gatherers.
 * @returns run summary {runId, backend, counts, budgetUsed, score}
 */
async function runAuditForScope({ scopeType, scopeId, limits = DEFAULTS, trigger = 'manual', dataProvider }) {
  const startedTs = new Date().toISOString();
  const now = startedTs;
  const store = await getStore();
  const budget = createBudget();
  const modelFns = await buildModelFns(budget);
  const cfg = await getConfig();
  const detectors = cfg.detectors;

  const gathered = dataProvider
    ? await dataProvider()
    : scopeType === 'space'
      ? await auditSpace(scopeId, { limits, detectors, modelFns, now })
      : await auditProject(scopeId, { limits, detectors, modelFns, now });
  const { pages, issues, corpus, coverage } = gathered;

  const findingsByDetector = { staleness: [], contradiction: [], orphan: [], duplicate: [], owner: [] };
  const counts = { candidates: 0, judged: 0, kept: 0 };

  // D1 staleness (space audits; project audits have no page corpus)
  if (detectors.staleness && pages.length) {
    findingsByDetector.staleness = detectStaleness({ now, pages });
  }

  // D3 orphan
  if (detectors.orphan) {
    findingsByDetector.orphan = detectOrphans({ now, issues });
  }

  // D2 contradiction (pure core; model judge optional)
  if (detectors.contradiction && corpus.length) {
    const res = await detectContradictions({
      now,
      sources: corpus,
      extractClaims: modelFns.extractClaims,
      judge: modelFns.judgeContradiction,
    });
    findingsByDetector.contradiction = res.findings;
    counts.judged += res.judgedCount;
    counts.candidates += res.candidates;
  }

  // D4 duplicates (space audits only)
  if (detectors.duplicate && pages.length > 1) {
    const dup = detectDuplicates({ pages, judge: modelFns.judgeDuplicate });
    const dupRes = await dup.findingsPromise;
    findingsByDetector.duplicate = dupRes.findings;
    counts.judged += dupRes.judged;
  }

  // D5 owner gaps (staleness correlation per spec D5: "S1 if also stale")
  if (detectors.owner) {
    const stalenessByPage = new Map(findingsByDetector.staleness.map((f) => [f.subject.ref, f.score]));
    const artifacts = pages.map((p) => ({
      pageId: p.pageId, title: p.title, url: p.url, spaceId: p.spaceId, labels: p.labels,
      inboundLinks: p.inboundLinks, openIssueRefs: issues.filter((i) => (p.text || '').includes(i.key) && i.open).length,
      lastModified: p.lastModified, lastEditor: p.lastEditor || null,
      stalenessScore: stalenessByPage.get(p.pageId) || 0,
    }));
    findingsByDetector.owner = detectOwnerGaps({ now, artifacts });
  }

  // stamp hashes + persist
  const allFindings = [
    ...findingsByDetector.staleness,
    ...findingsByDetector.contradiction,
    ...findingsByDetector.orphan,
    ...findingsByDetector.duplicate,
    ...findingsByDetector.owner,
  ].map((f) => ({
    ...f,
    dedupHash: dedupHash(f.type, f.scope, f.subject.ref, f.anchor),
  }));
  counts.kept = allFindings.length;

  const runId = await store.insertRun({
    detector: 'full',
    scopeType,
    scopeId,
    status: coverage.notes.length ? 'partial' : 'ok',
    coverage,
    counts,
    budgetUsed: budget.totalUsed(),
    startedTs,
    finishedTs: new Date().toISOString(),
  });
  const upsert = await store.upsertFindings(scopeType, scopeId, allFindings, runId, new Date().toISOString());

  // D6 score
  const artifactCount = pages.length + issues.length;
  const audited = (scopeType === 'space' ? coverage.pages_read : coverage.issues_read) + (scopeType === 'space' ? issues.length : 0);
  const score = computeHealthScore({
    artifactCount,
    audited,
    findingsByDetector: Object.fromEntries(
      Object.entries(findingsByDetector).map(([d, arr]) => [d, arr.map((f) => ({ severity: f.severity }))]),
    ),
  });
  await store.insertScore({
    scopeType, scopeId, total: score.total, subscores: score.subscores,
    weights: score.weights, coverageFlag: score.coverage_flag, runId, ts: new Date().toISOString(),
  });

  return {
    ok: true,
    backend: store.backend,
    runId,
    scopeType,
    scopeId,
    coverage,
    counts: { ...counts, ...upsert },
    budgetUsed: budget.snapshot(),
    score,
    trigger,
  };
}

module.exports = { runAuditForScope, getConfig, DEFAULTS };
