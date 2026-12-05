# GroundTruth

**Context Integrity & AI-Grounding Auditor for Atlassian** — Codegeist 2026 entry
(Apps for Software Teams · bonus targets: Rovo Agents, MCP, Teamwork Graph).

Teams don't lack information; they lack *trustworthy* information. GroundTruth grades the
health of your team's context — stale, contradictory, orphaned, duplicated, and ownerless
knowledge — with **evidence-first findings**, then drafts **human-approved repairs**, so
humans and AI agents stop acting on rotten information.

## What it does

- **Context Health Dashboard** (Jira project page, issue panel, Confluence macro): a 0–100
  score with five sub-scores (staleness, contradiction, orphan, duplicate, owner), deltas,
  integration chips, and a low-data honesty flag.
- **Evidence drawer**: every finding carries exact quotes, timestamps, source links, and a
  deterministic score breakdown. No black-box scores.
- **Defect queue**: severity-ranked findings (S1–S4) across scopes with lifecycle status.
- **Repairs (human-approved)**: draft updates, link suggestions, merge plans, owner
  proposals, supersede notes — applied *as the approving user*, never silently.
- **Rovo agent** (`rovo:agent`): "How healthy is this space?" / "What contradicts ADR-014?" —
  always answers with evidence.
- **MCP server** (`rovo:mcp`): 6 tools for external agents + open-source
  [SKILL.md](skills/context-first/SKILL.md) — "agents should GroundTruth their context first."
- **Teamwork Graph enrichment** behind a canary with automatic REST fallback.

## Docs

- [FLOW.md](FLOW.md) — decision log & work log (start here to understand the codebase)
- [docs/INSTALL.md](docs/INSTALL.md) — install + judge instructions
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — layered design & degradation contract
- [docs/BENCHMARK.md](docs/BENCHMARK.md) — pre-registered benchmark (P/R/F1 measured)
- [docs/CLAIMS.md](docs/CLAIMS.md) — judging criteria → evidence map
- [docs/DEMO-SCRIPT.md](docs/DEMO-SCRIPT.md) — video storyboard

## Development

```bash
npm install
npm run validate:manifest   # offline manifest schema + cross-module checks
npm test                    # node --test (79 tests, pure core)
npm run benchmark           # deterministic fixture benchmark
npx forge build             # needs forge login + Node ≥ 22.23.4
```

**Model layer is opt-in and default OFF** (Forge LLM API is billable) — all detectors run
fully deterministically without it. See `docs/INSTALL.md → Enabling AI enrichment`.
