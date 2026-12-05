'use strict';
/**
 * Benchmark harness (spec §11): runs the REAL detectors over the pre-registered
 * fixture corpus and compares findings vs seed/expected_findings.json.
 * Reports precision / recall / F1 per detector + the health-score separation.
 * Usage: node seed/benchmark.js
 */
const fs = require('fs');
const path = require('path');

const { detectStaleness } = require('../src/detectors/staleness');
const { detectOrphans } = require('../src/detectors/orphan');
const { detectContradictions } = require('../src/detectors/contradiction');
const { detectDuplicates } = require('../src/detectors/duplicates');
const { computeHealthScore } = require('../src/detectors/healthScore');
const { dedupHash } = require('../src/domain/dedupe');

const corpus = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'corpus.json'), 'utf8'));
const expected = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'expected_findings.json'), 'utf8')).cases;
const { now, pages, issues, sources } = corpus;

async function main() {
  const byType = { staleness: [], contradiction: [], orphan: [], duplicate: [], owner: [] };

  byType.staleness = detectStaleness({ now, pages });
  byType.orphan = detectOrphans({ now, issues });
  const contra = await detectContradictions({ now, sources });
  byType.contradiction = contra.findings;
  const dup = detectDuplicates({ pages });
  byType.duplicate = (await dup.findingsPromise).findings;

  // match expected ↔ detected by (type, subject_refs overlap)
  const rows = expected.map((exp) => {
    const hit = byType[exp.type].find((f) => {
      const refs = f.subject.ref.split('|');
      return (exp.subject_refs || []).every((r) => refs.includes(r)) ||
        (exp.subject_refs || []).some((r) => refs.includes(r));
    });
    return { seed: exp.seed_key, type: exp.type, expectedSev: exp.severity, detected: Boolean(hit), gt: hit ? hit.subject.ref : null, sev: hit ? hit.severity : null, score: hit ? hit.score : null };
  });
  // false positives: detected findings whose subject refs match NO expected case of that type
  const expectedRefs = new Set(expected.flatMap((e) => e.subject_refs || []));
  const fps = [];
  for (const [type, findings] of Object.entries(byType)) {
    for (const f of findings) {
      const refs = f.subject.ref.split('|');
      if (!refs.some((r) => expectedRefs.has(r))) fps.push({ type, subject: f.subject.ref, summary: f.evidence.summary });
    }
  }

  const metrics = {};
  for (const type of Object.keys(byType)) {
    const cases = rows.filter((r) => r.type === type);
    const tp = cases.filter((r) => r.detected).length;
    const fn = cases.length - tp;
    const fp = fps.filter((x) => x.type === type).length;
    const precision = tp + fp > 0 ? tp / (tp + fp) : null;
    const recall = tp + fn > 0 ? tp / (tp + fn) : null;
    const f1 = precision != null && recall != null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall) : null;
    metrics[type] = {
      expected: cases.length, tp, fn, fp,
      precision: precision != null ? Number(precision.toFixed(2)) : null,
      recall: recall != null ? Number(recall.toFixed(2)) : null,
      f1: f1 != null ? Number(f1.toFixed(2)) : null,
    };
  }

  // health-score separation: seeded-broken scope vs clean control scope
  const findingsByDetector = Object.fromEntries(Object.entries(byType).map(([d, arr]) => [d, arr.map((f) => ({ severity: f.severity }))]));
  const broken = computeHealthScore({ artifactCount: pages.length + issues.length, findingsByDetector });
  const clean = computeHealthScore({ artifactCount: 25, findingsByDetector: {} });

  const out = {
    now,
    metrics,
    health_score: { seeded_scope: broken.total, clean_control: clean.total, separation: Number((clean.total - broken.total).toFixed(2)) },
    misses: rows.filter((r) => !r.detected),
    false_positives: fps,
  };
  fs.writeFileSync(path.join(__dirname, 'benchmark_results.json'), JSON.stringify(out, null, 2));

  console.log('══ GroundTruth benchmark (deterministic fixtures, pre-registered) ══');
  for (const [t, m] of Object.entries(metrics)) {
    console.log(`${t.padEnd(14)} expected=${m.expected} TP=${m.tp} FN=${m.fn} FP=${m.fp} P=${m.precision} R=${m.recall} F1=${m.f1}`);
  }
  console.log(`health score: broken=${out.health_score.seeded_scope} clean=${out.health_score.clean_control} Δ=${out.health_score.separation}`);
  if (out.misses.length) console.log('misses:', out.misses.map((m) => `${m.seed}(${m.type})`).join(', '));
  if (fps.length) console.log('false positives:', fps.map((f) => `${f.type}:${f.subject}`).join(', '));
}

main().catch((e) => { console.error(e); process.exit(1); });
