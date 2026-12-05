'use strict';
/**
 * D6 — Health Score aggregation. Spec §D6. PURE.
 *
 * subscore_d = 100 × (1 − min(1, Σ severity_weight / normaliser_d))
 * normaliser_d = clamp(scope_artifacts / 10, 3, 40)
 * health = 100 − Σ w_d × (100 − subscore_d) / Σw   (w default: staleness .30,
 * contradiction .30, orphan .15, duplicate .15, owner .10)
 *
 * Honesty: scopes with < 10 artifacts are flagged coverage_flag='low_data'
 * ("score indicative only") — never claim a confident 100 on empty data.
 */

const { subscore, healthScore } = require('../domain/ramp');

const LOW_DATA_THRESHOLD = 10;

/**
 * @param {Object} input
 * @param {number} input.artifactCount pages + issues in scope
 * @param {Object<string, Array<{severity}>>} input.findingsByDetector e.g. {staleness: [...], contradiction: [...]}
 * @param {Object} [input.weights] overrides
 * @param {number} [input.audited] artifacts actually audited (for coverage honesty)
 */
function computeHealthScore({ artifactCount, findingsByDetector, weights, audited }) {
  const sub = {};
  for (const d of ['staleness', 'contradiction', 'orphan', 'duplicate', 'owner']) {
    sub[d] = subscore(findingsByDetector && findingsByDetector[d] ? findingsByDetector[d] : [], artifactCount);
  }
  const total = healthScore(sub, weights);
  const lowData = artifactCount < LOW_DATA_THRESHOLD;
  return {
    total: Math.round(total * 100) / 100,
    subscores: sub,
    weights: weights || null,
    coverage_flag: lowData ? 'low_data' : 'ok',
    artifact_count: artifactCount,
    audited: typeof audited === 'number' ? audited : artifactCount,
  };
}

module.exports = { computeHealthScore, LOW_DATA_THRESHOLD };
