'use strict';
/**
 * Domain primitives for GroundTruth scoring (spec §D1, §D6).
 * PURE — no Forge imports. Everything here is unit-tested.
 */

/** Clamp x into [0, 1]. */
function clamp01(x) {
  if (Number.isNaN(x)) return 0;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x;
}

/**
 * ramp(x, lo, hi) = 0 below lo, 1 above hi, linear between (spec D1).
 */
function ramp(x, lo, hi) {
  if (!Number.isFinite(x)) return 0;
  if (x <= lo) return 0;
  if (x >= hi) return 1;
  return (x - lo) / (hi - lo);
}

/** Severity weights (spec D6). */
const SEVERITY_WEIGHTS = { S1: 4, S2: 2.5, S3: 1.2, S4: 0.6 };
const SEVERITIES = ['S1', 'S2', 'S3', 'S4'];

/** Downgrade one level (S1→S2→S3→S4), floor S4. Used by orphan social-context rule. */
function downgradeSeverity(sev) {
  const i = SEVERITIES.indexOf(sev);
  return SEVERITIES[Math.min(i + 1, SEVERITIES.length - 1)];
}

/** Health-score detector weights (spec D6). */
const DETECTOR_WEIGHTS = {
  staleness: 0.30,
  contradiction: 0.30,
  orphan: 0.15,
  duplicate: 0.15,
  owner: 0.10,
};

/** Labels that mark an artifact as decision-critical (spec D1/D5). */
const CRITICAL_LABELS = ['runbook', 'adr', 'decision', 'onboarding', 'policy', 'architecture'];

/** Jira priorities treated as high-severity for orphan escalations. */
const HIGH_PRIORITIES = ['Highest', 'High'];

/**
 * normaliser_d = scope artifact count / 10, clamped to [3, 40] (spec D6).
 */
function normaliser(artifactCount) {
  return Math.max(3, Math.min(40, artifactCount / 10));
}

/**
 * Compute one detector sub-score: 100 × (1 − min(1, Σ weight / normaliser)).
 * @param {Array<{severity: string}>} findings findings of THIS detector in this scope
 * @param {number} artifactCount pages+issues in scope
 */
function subscore(findings, artifactCount) {
  const sum = (findings || []).reduce(
    (acc, f) => acc + (SEVERITY_WEIGHTS[f.severity] ?? SEVERITY_WEIGHTS.S4),
    0,
  );
  const n = normaliser(artifactCount);
  return Math.round(100 * (1 - Math.min(1, sum / n)) * 100) / 100;
}

/**
 * Aggregate health score (spec D6):
 * health = 100 − Σ_d w_d × (100 − subscore_d) / Σw
 * @param {Object<string, number>} sub scores per detector (0-100)
 * @param {Object<string, number>} [weights] overrides of DETECTOR_WEIGHTS
 */
function healthScore(sub, weights) {
  const w = { ...DETECTOR_WEIGHTS, ...(weights || {}) };
  const totalW = Object.values(w).reduce((a, b) => a + b, 0);
  const penalty = Object.entries(w).reduce(
    (acc, [d, wd]) => acc + wd * (100 - (sub[d] ?? 100)),
    0,
  );
  return Math.round((100 - penalty / totalW) * 100) / 100;
}

/** Days between two ISO timestamps (a - b in days). */
function daysBetween(aIso, bIso) {
  const a = new Date(aIso).getTime();
  const b = new Date(bIso).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return (a - b) / 86400000;
}

/** ISO timestamp for "now minus n days". */
function isoDaysAgo(n, now = new Date()) {
  return new Date(now.getTime() - n * 86400000).toISOString();
}

module.exports = {
  clamp01,
  ramp,
  SEVERITY_WEIGHTS,
  SEVERITIES,
  DETECTOR_WEIGHTS,
  CRITICAL_LABELS,
  HIGH_PRIORITIES,
  downgradeSeverity,
  normaliser,
  subscore,
  healthScore,
  daysBetween,
  isoDaysAgo,
};
