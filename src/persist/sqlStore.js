'use strict';
/**
 * Forge SQL store (primary). Implements the store interface (see store.js).
 * Every method degrades loudly: failures throw so the factory can fall back to KVS.
 */
const { sql } = require('@forge/sql');
const { DDL } = require('./schema');
const { gtKey } = require('../domain/dedupe');

let schemaReady = false;

async function ensureSchema() {
  if (schemaReady) return;
  for (const stmt of DDL) {
    await sql.executeRaw(stmt);
  }
  schemaReady = true;
}

function rowToFinding(r) {
  return {
    id: Number(r.id),
    gtKey: r.gt_key && r.gt_key !== '' ? r.gt_key : gtKey(r.id),
    dedupHash: r.dedup_hash,
    type: r.type,
    severity: r.severity,
    score: r.score === null || r.score === undefined ? null : Number(r.score),
    scopeType: r.scope_type,
    scopeId: r.scope_id,
    subjectKind: r.subject_kind,
    subjectRef: r.subject_ref,
    subjectTitle: r.subject_title,
    evidence: typeof r.evidence === 'string' ? JSON.parse(r.evidence) : r.evidence,
    status: r.status,
    firstSeenTs: r.first_seen_ts,
    lastSeenTs: r.last_seen_ts,
    resolvedTs: r.resolved_ts,
    runId: r.run_id === null || r.run_id === undefined ? null : Number(r.run_id),
  };
}

const sqlStore = {
  backend: 'sql',

  async init() {
    await ensureSchema();
  },

  /**
   * Upsert findings keyed by dedup_hash. Re-detected findings bump last_seen_ts and
   * refresh evidence; resolved/false_positive findings are never resurrected.
   */
  async upsertFindings(scopeType, scopeId, findings, runId, nowIso) {
    const result = { inserted: 0, updated: 0, skipped: 0 };
    for (const f of findings) {
      const existing = await sql
        .prepare('SELECT id, gt_key, status, dedup_hash FROM finding WHERE dedup_hash = ?')
        .bindParams(f.dedupHash)
        .execute();
      const rows = existing.rows || existing;
      if (rows && rows.length > 0) {
        const row = rows[0];
        if (row.status === 'resolved' || row.status === 'false_positive') {
          result.skipped += 1;
          continue;
        }
        await sql
          .prepare('UPDATE finding SET last_seen_ts = ?, evidence = ?, severity = ?, score = ?, run_id = ? WHERE id = ?')
          .bindParams(nowIso, JSON.stringify(f.evidence), f.severity, f.score, runId, row.id)
          .execute();
        result.updated += 1;
        continue;
      }
      const ins = await sql
        .prepare(`INSERT INTO finding (gt_key, dedup_hash, type, severity, score, scope_type, scope_id,
                   subject_kind, subject_ref, subject_title, evidence, status, first_seen_ts, last_seen_ts, run_id)
                   VALUES ('', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`)
        .bindParams(
          f.dedupHash, f.type, f.severity, f.score, scopeType, scopeId,
          f.subject.kind, f.subject.ref, (f.subject.title || '').slice(0, 250),
          JSON.stringify(f.evidence), nowIso, nowIso, runId,
        )
        .execute();
      const insertId = ins.insertId ?? ins.insertId;
      await sql
        .prepare("UPDATE finding SET gt_key = CONCAT('GT-', LPAD(CAST(id AS CHAR), 6, '0')) WHERE id = ?")
        .bindParams(insertId)
        .execute();
      result.inserted += 1;
    }
    return result;
  },

  async listFindings({ scopeType, scopeId, type, severity, status, limit = 100, offset = 0 } = {}) {
    const where = [];
    const params = [];
    if (scopeType) { where.push('scope_type = ?'); params.push(scopeType); }
    if (scopeId) { where.push('scope_id = ?'); params.push(scopeId); }
    if (type) { where.push('type = ?'); params.push(type); }
    if (severity) { where.push('severity = ?'); params.push(severity); }
    if (status) { where.push('status = ?'); params.push(status); }
    else if (status !== 'ALL') { where.push("status IN ('open','acknowledged')"); }
    const q = `SELECT * FROM finding ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY FIELD(severity,'S1','S2','S3','S4'), score DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));
    const res = await sql.prepare(q).bindParams(...params).execute();
    return (res.rows || res || []).map(rowToFinding);
  },

  async getFinding(gtKeyIn) {
    const res = await sql.prepare('SELECT * FROM finding WHERE gt_key = ?').bindParams(gtKeyIn).execute();
    const rows = res.rows || res || [];
    return rows.length ? rowToFinding(rows[0]) : null;
  },

  async setFindingStatus(gtKeyIn, status, actor, nowIso) {
    const resolvedTs = status === 'resolved' || status === 'false_positive' ? nowIso : null;
    await sql
      .prepare('UPDATE finding SET status = ?, resolved_ts = COALESCE(?, resolved_ts) WHERE gt_key = ?')
      .bindParams(status, resolvedTs, gtKeyIn)
      .execute();
    await sql
      .prepare('INSERT INTO feedback (finding_gt_key, label, actor, ts) VALUES (?, ?, ?, ?)')
      .bindParams(gtKeyIn, status === 'false_positive' ? 'false_positive' : 'confirmed', actor || 'user', nowIso)
      .execute();
    return this.getFinding(gtKeyIn);
  },

  async insertRun({ detector, scopeType, scopeId, env, status, coverage, counts, budgetUsed, startedTs, finishedTs }) {
    const res = await sql
      .prepare(`INSERT INTO detector_run (detector, scope_type, scope_id, env, status, coverage, counts, budget_used, started_ts, finished_ts)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bindParams(detector, scopeType, scopeId, env || 'development', status,
        JSON.stringify(coverage || {}), JSON.stringify(counts || {}), budgetUsed || 0, startedTs, finishedTs)
      .execute();
    return Number(res.insertId);
  },

  async insertScore({ scopeType, scopeId, total, subscores, weights, coverageFlag, runId, ts }) {
    const res = await sql
      .prepare(`INSERT INTO health_score (scope_type, scope_id, total, subscores, weights, coverage_flag, run_id, ts)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bindParams(scopeType, scopeId, total, JSON.stringify(subscores), JSON.stringify(weights || {}),
        coverageFlag, runId, ts)
      .execute();
    return Number(res.insertId);
  },

  async getLatestScore(scopeType, scopeId) {
    const res = await sql
      .prepare('SELECT * FROM health_score WHERE scope_type = ? AND scope_id = ? ORDER BY id DESC LIMIT 1')
      .bindParams(scopeType, scopeId)
      .execute();
    const rows = res.rows || res || [];
    if (!rows.length) return null;
    const r = rows[0];
    return {
      total: Number(r.total),
      subscores: typeof r.subscores === 'string' ? JSON.parse(r.subscores) : r.subscores,
      weights: typeof r.weights === 'string' ? JSON.parse(r.weights) : r.weights,
      coverageFlag: r.coverage_flag,
      runId: r.run_id ? Number(r.run_id) : null,
      ts: r.ts,
    };
  },

  async listScoreHistory(scopeType, scopeId, limit = 14) {
    const res = await sql
      .prepare('SELECT * FROM health_score WHERE scope_type = ? AND scope_id = ? ORDER BY id DESC LIMIT ?')
      .bindParams(scopeType, scopeId, Number(limit))
      .execute();
    const rows = res.rows || res || [];
    return rows.reverse().map((r) => ({
      total: Number(r.total),
      subscores: typeof r.subscores === 'string' ? JSON.parse(r.subscores) : r.subscores,
      ts: r.ts,
    }));
  },

  async insertRepair({ findingGtKey, kind, payload, createdBy, nowIso }) {
    const res = await sql
      .prepare(`INSERT INTO repair_action (finding_gt_key, kind, payload, status, created_by, created_ts)
                VALUES (?, ?, ?, 'drafted', ?, ?)`)
      .bindParams(findingGtKey, kind, JSON.stringify(payload), createdBy || 'user', nowIso)
      .execute();
    return { id: Number(res.insertId), status: 'drafted' };
  },

  async updateRepair(id, { status, appliedBy, nowIso }) {
    await sql
      .prepare('UPDATE repair_action SET status = ?, applied_by = ?, applied_ts = COALESCE(?, applied_ts) WHERE id = ?')
      .bindParams(status, appliedBy || null, nowIso, Number(id))
      .execute();
    const res = await sql.prepare('SELECT * FROM repair_action WHERE id = ?').bindParams(Number(id)).execute();
    const rows = res.rows || res || [];
    if (!rows.length) return null;
    const r = rows[0];
    return {
      id: Number(r.id),
      findingGtKey: r.finding_gt_key,
      kind: r.kind,
      payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
      status: r.status,
      createdBy: r.created_by,
      appliedBy: r.applied_by,
      createdTs: r.created_ts,
      appliedTs: r.applied_ts,
    };
  },

  async listRepairs(gtKeyIn) {
    const res = await sql
      .prepare('SELECT * FROM repair_action WHERE finding_gt_key = ? ORDER BY id DESC')
      .bindParams(gtKeyIn)
      .execute();
    const rows = res.rows || res || [];
    return rows.map((r) => ({
      id: Number(r.id),
      findingGtKey: r.finding_gt_key,
      kind: r.kind,
      payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
      status: r.status,
      createdBy: r.created_by,
      appliedBy: r.applied_by,
      createdTs: r.created_ts,
      appliedTs: r.applied_ts,
    }));
  },

  async insertBenchmarkCase({ seedKey, expected, nowIso }) {
    await sql
      .prepare('INSERT INTO benchmark_case (seed_key, expected, registered_ts) VALUES (?, ?, ?)')
      .bindParams(seedKey, JSON.stringify(expected), nowIso)
      .execute();
  },

  async listBenchmarkCases() {
    const res = await sql.prepare('SELECT * FROM benchmark_case ORDER BY id').execute();
    const rows = res.rows || res || [];
    return rows.map((r) => ({
      seedKey: r.seed_key,
      expected: typeof r.expected === 'string' ? JSON.parse(r.expected) : r.expected,
      registeredTs: r.registered_ts,
    }));
  },

  async countArtifacts(scopeType, scopeId) {
    const res = await sql
      .prepare("SELECT COUNT(*) AS n FROM finding WHERE scope_type = ? AND scope_id = ? AND status IN ('open','acknowledged')")
      .bindParams(scopeType, scopeId)
      .execute();
    const rows = res.rows || res || [];
    return rows.length ? Number(rows[0].n) : 0;
  },
};

module.exports = { sqlStore, ensureSchema };
