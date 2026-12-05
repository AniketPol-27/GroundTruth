'use strict';
/**
 * Integration canaries (spec P4): probe TWG / LLM / SQL availability once per cold start,
 * cache in KVS with a TTL, and expose an honest status object for the UI chips.
 */
const { kvs } = require('@forge/kvs');
const twgClient = require('../adapters/twgClient');
const rovoInvoker = require('../adapters/rovoInvoker');

const TTL_MS = 60 * 60 * 1000; // 1h

async function getCached(key) {
  try {
    const raw = await kvs.get(`canary:${key}`);
    if (raw === null || raw === undefined) return null;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || !parsed.ts || Date.now() - new Date(parsed.ts).getTime() > TTL_MS) return null;
    return parsed.ok;
  } catch (e) {
    return null;
  }
}

async function setCached(key, ok) {
  try {
    await kvs.set(`canary:${key}`, JSON.stringify({ ok, ts: new Date().toISOString() }));
  } catch (e) { /* caching must never break the audit */ }
}

/**
 * @returns {Promise<{sql: boolean|null, twg: boolean, llm: boolean, checkedAt: string}>}
 * `sql` is resolved by the store factory (null = not probed in this path).
 */
async function getCanaryFlags() {
  const [twgCached, llmCached] = await Promise.all([getCached('twg'), getCached('llm')]);
  const twg = twgCached !== null ? twgCached : await (async () => {
    const ok = await twgClient.canary();
    await setCached('twg', ok);
    return ok;
  })();
  const llm = llmCached !== null ? llmCached : await (async () => {
    const ok = await rovoInvoker.isLlmEnabled();
    await setCached('llm', ok);
    return ok;
  })();
  return { sql: null, twg, llm, checkedAt: new Date().toISOString() };
}

module.exports = { getCanaryFlags, getCached, setCached };
