'use strict';
/**
 * Model-usage budgets per nightly run, per site (spec §10.4). Deterministic counters.
 * Counts are logged into detector_run.budget_used; configurable via cfg (KVS).
 */

const DEFAULT_CAPS = {
  extractClaims: 40,      // docs (corpus cap, spec D2)
  judgeContradiction: 200, // pairs; overflow queued to next run
  semanticStaleness: 25,   // only pages ≥0.65 & churn ≥3
  judgeDuplicate: 60,      // only cosine ≥ 0.42
  suggestLinks: 20,
  draftRepair: 15,         // user-triggered only (never nightly)
};

function createBudget(caps = {}) {
  const limits = { ...DEFAULT_CAPS, ...caps };
  const used = {};
  return {
    limits,
    used,
    trySpend(action) {
      if (!(action in limits)) return true;
      used[action] = (used[action] || 0) + 1;
      return used[action] <= limits[action];
    },
    totalUsed() {
      return Object.values(used).reduce((a, b) => a + b, 0);
    },
    snapshot() {
      return { ...used };
    },
  };
}

/** Module-level default budget for synchronous action paths; orchestrators create per-run budgets. */
const budgets = createBudget();

module.exports = { budgets, createBudget, DEFAULT_CAPS };
