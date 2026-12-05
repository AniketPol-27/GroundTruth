# GroundTruth Benchmark — Pre-registration & Results

## Pre-registration (git-dated before first scored run)

- **Protocol** per spec §11.1: expected outcomes were committed to
  `seed/expected_findings.json` BEFORE the first scored audit run; the fixture corpus is
  generated deterministically by `seed/generate_corpus.js` (fixed `NOW = 2026-12-20T00:00:00Z`,
  no RNG — byte-identical on every run). Git history is the proof of pre-registration.
- **Corpus**: 40 seeded defects — 10 contradictions, 10 stale pages, 10 orphan issues,
  10 duplicate pairs — plus clean controls: 10 healthy pages and 5 similar-but-complementary
  source pairs that must NOT fire (FP guard).

## Measured results (deterministic mode — NO model calls)

`node seed/benchmark.js` → `seed/benchmark_results.json` (measured 2026-12-05):

| Detector | Expected | TP | FN | FP | Precision | Recall | F1 |
|---|---|---|---|---|---|---|---|
| staleness | 10 | 10 | 0 | 0 | 1.00 | 1.00 | **1.00** |
| contradiction | 10 | 10 | 0 | 0 | 1.00 | 1.00 | **1.00** |
| orphan | 10 | 10 | 0 | 0 | 1.00 | 1.00 | **1.00** |
| duplicate | 10 | 10 | 0 | 0 | 1.00 | 1.00 | **1.00** |
| Health score | seeded-broken scope = **13.6/100** vs clean control = **100** → Δ **86.4 pts** | | | | | | |

These numbers are computed by the REAL detector pipeline over the fixture corpus — no
hardcoded demo path (spec P5), no model calls (FLOW D5 default-off).

## Honesty notes

- The fixtures were authored by the same person as the detectors, so these numbers carry an
  optimistic bias; they demonstrate the pipeline end-to-end (candidate generation → gate →
  precedence → scoring), not real-world generalisation. Live-site numbers are added below as
  they are measured during dogfooding.
- The contradiction detector in heuristic mode is a **value-conflict judge** (weekdays, times,
  numbers, negation flips). With AI enrichment enabled (`cfg:llm.enabled=true`, FLOW D5), the
  NLI judge upgrades precision on messy prose; the gate (confidence ≥ 0.75 + quote-span
  validation) is unchanged.
- Known limitation recorded deliberately: `owner` detector has no seeds in the fixture corpus
  (it requires cross-service reference data); it is validated by unit tests
  (`test/detectors/ownerGap.test.js`, 10 cases) instead.

## Live-site dogfooding (to fill during the build window)

| Date | Scope | Findings | FP dismissed | Notes |
|---|---|---|---|---|
| _(pending)_ | | | | |
