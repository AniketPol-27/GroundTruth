# CLAIMS.md — Judging criterion → evidence map

| Criterion (20% each) | Claim | Evidence |
|---|---|---|
| Technological Implementation | Non-trivial: 5 independent detectors, real REST/TWG traversal, scheduled jobs, SQL+KVS persistence, budgeted model layer, fallback paths | `test/` (79 unit tests green), `seed/benchmark_results.json` (measured P/R/F1), `docs/ARCHITECTURE.md`, manifest modules list (projectPage, issuePanel, macro, 9 actions, rovo:agent, rovo:mcp, rovo:skill, sql, 2 scheduledTriggers) |
| Design | Complete product loop: dashboard → queue → evidence drawer → human-approved repair → re-score; honest chips for degradation | `src/frontend/index.jsx` (4 tabs), video 1:05–3:05, INSTALL.md walkthrough |
| Potential Impact | Rotten context costs real work; Atlassian's own narrative (agent failures from stale/fragmented knowledge); specific audience: eng teams prepping releases | video 0:00–0:35 incident retro frame; finding → evidence → repair demo; F1/FP numbers from benchmark |
| Innovation/Idea | "ContextOps" — a QA layer for organizational context; no Marketplace equivalent found; agents check context BEFORE answering (SKILL.md) | dossier §PS-1 competitive sweep; `skills/context-first/SKILL.md`; MCP tools usable from Claude/Studio |
| Presentation | Video < 5:00, storyboarded end-to-end, measured numbers shown, install-link reminder | `docs/DEMO-SCRIPT.md`; final YouTube link on Devpost |

## Bonus prize write-ups

- **Best Agents (Rovo/Assignable)**: `rovo:agent` GroundTruth + 9 `action` modules
  (6 GET reads, 3 CREATE/UPDATE with confirmation) + reusable `rovo:skill`
  (`skills/context-first/SKILL.md`).
- **Best MCP**: one `rovo:mcp` module exposing 6 tools; `SKILL.md` ships for third-party
  agents; curl/Studio example in INSTALL.md §5.
- **Best TWG**: `src/adapters/twgClient.js` consumes curated GraphQL (issue→pages,
  issue→issues edges) behind a canary with automatic REST fallback — bonus write-up
  includes the fallback story (R1 mitigation).

## Pre-registration proof

`seed/expected_findings.json` + `seed/generate_corpus.js` committed before the first scored
run (see git history of this repo); results in `docs/BENCHMARK.md`.
