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

/**
 * Pure scan-mode decision (unit-tested): scopes whose last full rescan is older than
 * FULL_RESCAN_DAYS widen the delta window to approximate a full pass (interval:day has
 * no time-of-day field — FLOW F9/D19).
 */
function decideScanMode(lastFullTs, now = Date.now()) {
  const full = !lastFullTs || (now - new Date(lastFullTs).getTime()) > FULL_RESCAN_DAYS * 86400000;
  return {
    full,
    windowHours: full ? 24 * 30 : 24,
    trigger: full ? 'nightly-full' : 'hourly-delta',
    limits: full ? { ...DELTA_LIMITS, maxPages: 60, maxIssues: 120, contradictionSources: 40 } : DELTA_LIMITS,
  };
}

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
    const mode = decideScanMode(full ? full.toISOString() : null);
    try {
      const res = await runAuditForScope({
        scopeType: s.type,
        scopeId: s.id,
        limits: mode.limits,
        trigger: mode.trigger,
      });
      if (mode.full) await markFullRescan(s.type, s.id);
      results.push({ scope: s, ok: true, ...res });
    } catch (e) {
      results.push({ scope: s, ok: false, error: e.message });
    }
  }
  return { ok: true, results };
}

module.exports = { runDelta, decideScanMode, FULL_RESCAN_DAYS, DELTA_LIMITS };
