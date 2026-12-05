# Installing & Testing GroundTruth (judge instructions)

> Time needed: ~3 minutes. Works on any Jira + Confluence Cloud site (Rovo optional).
> Nothing here requires developer tooling — the app is installed from a sharing link.

## 1. Install

1. Open the **installation link** (Devpost submission → "Installation" section).
2. Choose **Jira** → install → approve the scopes. Confluence admins additionally consent
   to the Teamwork-Graph scopes (org-admin); if you decline them, GroundTruth still works —
   it falls back to plain REST (the dashboard shows a "TWG fallback (REST)" chip).
3. Repeat the link for **Confluence** on the same site.

## 2. See a health score in < 3 minutes

1. Open any **Jira project** → left sidebar → **Context Health** (or open an issue →
   **Context Health** panel).
2. Press **Audit now**. The score, five sub-score bars, and findings appear.
3. Click any finding → the **evidence drawer** shows exact quotes, timestamps, source
   links, and the deterministic score breakdown.
4. Press **Draft repair** on a finding → **Approve latest repair** — the repair is applied
   *as your user* (a comment/banner proposal), and the finding resolves.

## 3. Optional: seeded demo story

With an Atlassian API token (id.atlassian.com → API tokens):

```
node seed/seed_demo_site.js --site <yoursite>.atlassian.net --email <email> --token <token> --project <KEY> --space <SPACEKEY>
```

Creates the S1 contradiction (Friday deploys vs ADR-014), an orphan epic, a duplicate pair,
and healthy controls — tagged `gt-seed`, idempotent. Re-run **Audit now**.

## 4. Optional: Rovo agent

Open **Rovo Chat** → agents → **GroundTruth**. Try:
- "How healthy is this space?"
- "What contradicts ADR-014?"
- "Which work items have no context links?"
- "Draft a fix for finding GT-000001"

## 5. Optional: MCP tools for external agents

Site admin → **Apps → Connected apps (MCP)** → enable **GroundTruth** → connect the MCP
endpoint in Rovo Studio / Claude / any MCP client. Six tools are exposed:
`get-health-score, list-findings, get-finding-evidence, staleness-report,
find-contradictions, orphan-work`. See `skills/context-first/SKILL.md` for the
"check context before answering" agent skill.

## 6. Troubleshooting

| Symptom | Meaning | Fix |
|---|---|---|
| "TWG fallback (REST)" chip | Teamwork Graph scopes declined / unavailable | None needed — REST fallback active |
| "low data — score indicative only" | Scope has < 10 artifacts | Audit a bigger space or seed the demo story |
| "AI enrichment off" chip | Model layer deliberately disabled by default (billable) | See "Enabling AI enrichment" below |
| Rovo agent missing | Rovo not enabled on the site plan | Core product unaffected |
| Empty findings | No audit ran for that scope yet | Press **Audit now** |

## Enabling AI enrichment (optional, billable — default OFF)

The model layer (semantic staleness claims, NLI contradiction judging, duplicate judging,
repair drafting) uses the Forge LLM API, which is **billed to the developer** — so it ships
disabled and the app is fully functional without it:

1. `npm i @forge/llm` (already in package.json) — no-op if present.
2. Uncomment the `llm:` module in `manifest.yml` (model: claude) and `forge deploy --approve MAJOR_VERSION_RULE`.
3. Flip the flag: set KVS key `cfg:llm` = `{"enabled":true}` (Confluence/GroundTruth Config tab or `forge storage`).

Budgets (spec §10.4) are enforced per run: extract-claims 40, judge-contradiction 200,
semantic-staleness 25, judge-duplicate 60, draft-repair 15.
