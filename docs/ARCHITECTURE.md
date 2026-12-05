# GroundTruth — Architecture

## Layered design (the "model describes, code decides" law)

```
USER SURFACES            Jira project page · Jira issue panel · Confluence macro ·
                         Rovo Chat agent · MCP tools (external agents)
        │
FORGE FUNCTIONS          src/index.js (9 Rovo actions + 2 scheduled triggers)
                         src/resolvers/index.js (UI Kit resolver)
        │
DETECTORS (PURE — zero @forge imports, unit-tested with node --test)
  src/detectors/staleness.js       D1 page-vs-reality drift
  src/detectors/contradiction.js   D2 claims → pairs → judge → gate → precedence
  src/detectors/orphan.js          D3 context islands
  src/detectors/duplicates.js      D4 TF-cosine + union-find clusters
  src/detectors/ownerGap.js        D5 critical knowledge with no shepherd
  src/detectors/healthScore.js     D6 score aggregation
        │
ADAPTERS (only files that touch Atlassian/networks)
  src/adapters/jiraClient.js      Jira REST v3 (JQL /search/jql, comments, users)
  src/adapters/confClient.js      Confluence v2 pages + v1 CQL/labels
  src/adapters/twgClient.js       Teamwork Graph curated GraphQL behind a canary
  src/adapters/rovoInvoker.js     Model layer (opt-in, budget-capped, default OFF)
        │
ORCHESTRATION
  src/orchestrate/runAudit.js     full audit per scope (chunked, idempotent)
  src/orchestrate/delta.js        hourly delta + weekly full rescan approximation
  src/orchestrate/budgets.js      model budget caps (spec §10.4)
  src/orchestrate/canary.js       integration probes cached in KVS
        │
PERSISTENCE  src/persist/store.js (factory) → sqlStore.js (Forge SQL, primary)
                                          → kvsStore.js (KVS fallback, same interface)
```

## Key flows

- **Dashboard load**: UI → resolver `getDashboard` → SQL (last score + findings) → render.
  No model calls; meta chips carry storage backend + canary flags honestly.
- **Audit run**: trigger/UI → `runAuditForScope` → gather (adapters) → pure detectors →
  upsert findings (SQL UNIQUE dedup_hash; resolved items never resurrected) → D6 score →
  run row. One invocation processes a bounded chunk; `dedup_hash` makes re-runs idempotent.
- **Contradiction pipeline**: claims (heuristic or LLM) → quote validation (substring match
  on normalised text) → blocking pairs → judge (heuristic value-conflicts or LLM NLI) →
  gate (confidence ≥ 0.75 model / ≥ 0.70 heuristic + span validation) → supersede &
  temporal suppression → deterministic precedence (Accepted ADR > newer version) → finding.
- **Repair**: proposals only (P2). `draftRepair` creates a `repair_action` row; approval
  executes `asUser()` (the approver) — comment/banner post — then resolves the finding.
- **Agent/MCP**: the same GET actions serve Rovo Chat and the MCP server (`rovo:mcp.tools`
  = action keys); writes are CREATE/UPDATE with prompt-level confirmation rules.

## Honest-degradation contract

| Dependency | If unavailable | Visible signal |
|---|---|---|
| Teamwork Graph | REST-only edges | "TWG fallback (REST)" chip |
| Forge LLM | deterministic detectors only | "AI enrichment off" chip; findings carry `judged:false` |
| Forge SQL | KVS fallback store, same interface | `store: kvs` chip |
| Rovo | dashboard unaffected | agent features degrade to info card |
| Tiny scope | score flagged low-data | "low data — score indicative only" |
