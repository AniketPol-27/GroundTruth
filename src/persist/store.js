'use strict';
/**
 * Store factory (FLOW D3): SQL primary → KVS fallback, chosen once per cold start via
 * a SQL canary (schema ensure). Callers get `{backend, ...api}` and must surface the
 * backend honestly in the UI (storage chip).
 */
const { sqlStore } = require('./sqlStore');
const { kvsStore } = require('./kvsStore');

let cached = null;

async function getStore(logger = console) {
  if (cached) return cached;
  try {
    await sqlStore.init();
    cached = sqlStore;
  } catch (e) {
    logger.warn(`[GroundTruth] SQL unavailable (${e && e.message}); using KVS fallback store.`);
    await kvsStore.init();
    cached = kvsStore;
  }
  return cached;
}

/**
 * Test seam: inject a store implementation (FLOW D3). Production code never calls this;
 * unit tests use it to run resolvers/orchestration without a Forge runtime.
 */
function __setStoreForTests(storeImpl) {
  cached = storeImpl;
}

module.exports = { getStore, __setStoreForTests };
