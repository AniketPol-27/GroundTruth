'use strict';
/**
 * Hourly delta scan (spec F7): bounded incremental audit — artifacts touched in the
 * last `windowHours` (24h) only; idempotent via dedup_hash; full rescan happens when
 * the last full scan for a scope is older than 7 days.
 */
const { runAuditForScope, getConfig } = require('./runAudit');
const { kvs } = require('@forge/kvs');

const FULL_RESCAN_DAYS = 7;
const DELTA_LIMITS = { maxPages: 30, maxIssues: 50, contradictionSources: 12 };

async function lastFullRescan(scopeType, scopeId) {
  const raw = await kvs.get(`state:lastFullRescan:${scopeType}:${scopeId}`);
  return raw ? new Date(typeof raw === 'string' ? JSON.parse(raw).ts : raw.ts) : null;
}

async function markFullRescan(scopeType, scopeId) {
  await kvs.set(`state:lastFullRescan:${scopeType}:${scopeId}`, JSON.stringify({ ts: new Date().toISOString() }));
}

async function runDelta({ scopes } = {}) {
  const cfg = await getConfig();
  const targets = scopes || cfg.scopes;
  const results = [];
  for (const s of targets) {
    const full = await lastFullRescan(s.type, s.id);
    const stale = !full || Date.now() - full.getTime() > FULL_RESCAN_DAYS * 86400000;
    const windowHours = stale ? 24 * 30 : 24; // approximate full rescan by widening the window
    try {
      const res = await runAuditForScope({
        scopeType: s.type,
        scopeId: s.id,
        limits: stale ? { ...DELTA_LIMITS, maxPages: 60, maxIssues: 120, contradictionSources: 40 } : DELTA_LIMITS,
        trigger: stale ? 'nightly-full' : 'hourly-delta',
      });
      if (stale) await markFullRescan(s.type, s.id);
      results.push({ scope: s, ok: true, ...res });
    } catch (e) {
      results.push({ scope: s, ok: false, error: e.message });
    }
  }
  return { ok: true, results };
}

module.exports = { runDelta, FULL_RESCAN_DAYS };
