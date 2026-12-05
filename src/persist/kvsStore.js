'use strict';
/**
 * KVS fallback store (same interface as sqlStore). Used when the SQL canary fails
 * (FLOW D3). Findings live as JSON docs ≤32KB (quotes capped by evidence builders);
 * indexes are maintained as arrays of keys.
 */
const { kvs } = require('@forge/kvs');
const { gtKey } = require('../domain/dedupe');

const SEQ = 'gt:seq:finding';
const IDX = 'gt:idx:findings';
const SCORE_IDX = 'gt:idx:scores';

async function getJson(key, fallback) {
  const v = await kvs.get(key);
  if (v === undefined || v === null) return fallback;
  return typeof v === 'string' ? JSON.parse(v) : v;
}

async function putJson(key, obj) {
  await kvs.set(key, JSON.stringify(obj));
}

function rowToFinding(doc) {
  return { ...doc, gtKey: doc.gtKey || gtKey(doc.id) };
}

const kvsStore = {
  backend: 'kvs',

  async init() {
    if ((await kvs.get(SEQ)) === null) await kvs.set(SEQ, '0');
    if ((await kvs.get(IDX)) === null) await kvs.set(IDX, JSON.stringify([]));
    if ((await kvs.get(SCORE_IDX)) === null) await kvs.set(SCORE_IDX, JSON.stringify([]));
  },

  async upsertFindings(scopeType, scopeId, findings, runId, nowIso) {
    const result = { inserted: 0, updated: 0, skipped: 0 };
    const idx = await getJson(IDX, []);
    const byHash = new Map();
    for (const key of idx) {
      const doc = await getJson(`gt:f:${key}`, null);
      if (doc) byHash.set(doc.dedupHash, doc);
    }
    for (const f of findings) {
      const existing = byHash.get(f.dedupHash);
      if (existing) {
        if (existing.status === 'resolved' || existing.status === 'false_positive') {
          result.skipped += 1;
          continue;
        }
        existing.lastSeenTs = nowIso;
        existing.evidence = f.evidence;
        existing.severity = f.severity;
        existing.score = f.score;
        existing.runId = runId;
        await putJson(`gt:f:${existing.id}`, existing);
        result.updated += 1;
        continue;
      }
      const seq = Number(await kvs.get(SEQ)) + 1;
      await kvs.set(SEQ, String(seq));
      const doc = {
        id: seq,
        gtKey: gtKey(seq),
        dedupHash: f.dedupHash,
        type: f.type,
        severity: f.severity,
        score: f.score,
        scopeType,
        scopeId,
        subjectKind: f.subject.kind,
        subjectRef: f.subject.ref,
        subjectTitle: (f.subject.title || '').slice(0, 250),
        evidence: f.evidence,
        status: 'open',
        firstSeenTs: nowIso,
        lastSeenTs: nowIso,
        resolvedTs: null,
        runId,
      };
      await putJson(`gt:f:${seq}`, doc);
      idx.push(String(seq));
      byHash.set(f.dedupHash, doc);
      result.inserted += 1;
    }
    await putJson(IDX, idx.slice(-5000));
    return result;
  },

  async listFindings({ scopeType, scopeId, type, severity, status, limit = 100, offset = 0 } = {}) {
    const idx = await getJson(IDX, []);
    let docs = [];
    for (const key of idx) {
      const doc = await getJson(`gt:f:${key}`, null);
      if (doc) docs.push(doc);
    }
    docs.sort((a, b) => (a.severity || 'S4').localeCompare(b.severity || 'S4') || (b.score || 0) - (a.score || 0));
    if (scopeType) docs = docs.filter((d) => d.scopeType === scopeType);
    if (scopeId) docs = docs.filter((d) => d.scopeId === scopeId);
    if (type) docs = docs.filter((d) => d.type === type);
    if (severity) docs = docs.filter((d) => d.severity === severity);
    if (status) docs = docs.filter((d) => d.status === status);
    else docs = docs.filter((d) => d.status === 'open' || d.status === 'acknowledged');
    return docs.slice(offset, offset + limit).map(rowToFinding);
  },

  async getFinding(gtKeyIn) {
    const idx = await getJson(IDX, []);
    const numeric = Number(String(gtKeyIn).replace('GT-', ''));
    if (!idx.includes(String(numeric))) return null;
    const doc = await getJson(`gt:f:${numeric}`, null);
    return doc ? rowToFinding(doc) : null;
  },

  async setFindingStatus(gtKeyIn, status, actor, nowIso) {
    const f = await this.getFinding(gtKeyIn);
    if (!f) return null;
    f.status = status;
    if (status === 'resolved' || status === 'false_positive') f.resolvedTs = nowIso;
    await putJson(`gt:f:${f.id}`, f);
    const fbIdx = await getJson('gt:idx:feedback', []);
    fbIdx.push({ gtKey: gtKeyIn, label: status === 'false_positive' ? 'false_positive' : 'confirmed', actor: actor || 'user', ts: nowIso });
    await putJson('gt:idx:feedback', fbIdx.slice(-1000));
    return rowToFinding(f);
  },

  async insertRun({ detector, scopeType, scopeId, env, status, coverage, counts, budgetUsed, startedTs, finishedTs }) {
    const runs = await getJson('gt:idx:runs', []);
    const id = runs.length ? Math.max(...runs.map((r) => r.id)) + 1 : 1;
    const run = {
      id, detector, scopeType, scopeId, env: env || 'development', status,
      coverage: coverage || {}, counts: counts || {}, budgetUsed: budgetUsed || 0,
      startedTs, finishedTs,
    };
    runs.push(run);
    await putJson('gt:idx:runs', runs.slice(-100));
    return id;
  },

  async insertScore({ scopeType, scopeId, total, subscores, weights, coverageFlag, runId, ts }) {
    const idx = await getJson(SCORE_IDX, []);
    const id = idx.length ? Math.max(...idx) + 1 : 1;
    idx.push(id);
    await putJson(SCORE_IDX, idx.slice(-500));
    const doc = { id, scopeType, scopeId, total, subscores, weights, coverageFlag, runId, ts };
    await putJson(`gt:s:${id}`, doc);
    return id;
  },

  async getLatestScore(scopeType, scopeId) {
    const idx = await getJson(SCORE_IDX, []);
    for (const id of [...idx].reverse()) {
      const doc = await getJson(`gt:s:${id}`, null);
      if (doc && doc.scopeType === scopeType && doc.scopeId === scopeId) {
        return { total: doc.total, subscores: doc.subscores, weights: doc.weights, coverageFlag: doc.coverageFlag, runId: doc.runId, ts: doc.ts };
      }
    }
    return null;
  },

  async listScoreHistory(scopeType, scopeId, limit = 14) {
    const idx = await getJson(SCORE_IDX, []);
    const docs = [];
    for (const id of [...idx].reverse()) {
      const doc = await getJson(`gt:s:${id}`, null);
      if (doc && doc.scopeType === scopeType && doc.scopeId === scopeId) docs.push({ total: doc.total, subscores: doc.subscores, ts: doc.ts });
      if (docs.length >= limit) break;
    }
    return docs.reverse();
  },

  async insertRepair({ findingGtKey, kind, payload, createdBy, nowIso }) {
    const idx = await getJson('gt:idx:repairs', []);
    const id = idx.length ? Math.max(...idx) + 1 : 1;
    idx.push(id);
    await putJson('gt:idx:repairs', idx.slice(-1000));
    const doc = { id, findingGtKey, kind, payload, status: 'drafted', createdBy: createdBy || 'user', createdTs: nowIso, appliedBy: null, appliedTs: null };
    await putJson(`gt:r:${id}`, doc);
    return { id, status: 'drafted' };
  },

  async updateRepair(id, { status, appliedBy, nowIso }) {
    const doc = await getJson(`gt:r:${id}`, null);
    if (!doc) return null;
    doc.status = status;
    doc.appliedBy = appliedBy || null;
    if (nowIso) doc.appliedTs = nowIso;
    await putJson(`gt:r:${id}`, doc);
    return doc;
  },

  async listRepairs(gtKeyIn) {
    const idx = await getJson('gt:idx:repairs', []);
    const docs = [];
    for (const id of [...idx].reverse()) {
      const doc = await getJson(`gt:r:${id}`, null);
      if (doc && doc.findingGtKey === gtKeyIn) docs.push(doc);
    }
    return docs;
  },

  async insertBenchmarkCase({ seedKey, expected, nowIso }) {
    const idx = await getJson('gt:idx:bench', []);
    idx.push({ seedKey, expected, registeredTs: nowIso });
    await putJson('gt:idx:bench', idx);
  },

  async listBenchmarkCases() {
    return getJson('gt:idx:bench', []);
  },

  async countArtifacts(scopeType, scopeId) {
    const idx = await getJson(IDX, []);
    let n = 0;
    for (const key of idx) {
      const doc = await getJson(`gt:f:${key}`, null);
      if (doc && doc.scopeType === scopeType && doc.scopeId === scopeId && ['open', 'acknowledged'].includes(doc.status)) n += 1;
    }
    return n;
  },
};

module.exports = { kvsStore };
