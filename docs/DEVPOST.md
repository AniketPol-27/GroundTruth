# Devpost Submission Draft (working copy — paste into the form, keep here in sync)

> Checklist: installation link · video <5:00 public YouTube · category · explanation of
> technology requirement · testing instructions · bonus write-ups · text description.
> Deadline: 22 Dec 2026, 12:00 PM PT. Draft saved on Devpost by Dec 18 (swag), final by Dec 20.

---

## Title
GroundTruth — your context, graded.

## Elevator pitch (short description)
Teams don't lack information; they lack *trustworthy* information. GroundTruth grades the
health of your team's context — stale, contradictory, orphaned, duplicated, and ownerless
knowledge — with evidence-first findings, then drafts human-approved repairs, so humans
and AI agents stop acting on rotten information.

## Category
Apps for Software Teams

## Description (long)
**The problem.** Runbooks describe systems that shipped differently. Two pages contradict
each other about the deploy process. Work items float unlinked to any goal or doc. Nobody
owns the pages everyone depends on. Atlassian's own narrative is blunt: stale documentation
and fragmented knowledge surface as **agent failures** — Rovo and every connected AI inherit
the rot at machine speed. Nobody measures context quality; nobody repairs it; nobody can
tell a leader "your ENG space would score 41/100 and here are the 12 defects dragging it down."

**What GroundTruth does.**
1. **Context Health Dashboard** (Jira project page, issue panel, Confluence macro): a 0–100
   score with five deterministic sub-scores — staleness drift, contradiction pairs, orphan
   work, duplicate clusters, owner gaps — plus trend bars, integration chips, and an honest
   low-data flag ("score indicative only" under 10 artifacts).
2. **Evidence-first defect queue**: every finding carries exact quotes, timestamps, source
   links, and a feature-by-feature score breakdown. The evidence drawer for contradictions
   shows both quotes side-by-side with the precedence verdict (which source wins and why).
   For staleness it shows the timeline: page last edited ▮ … N linked issues resolved after ▮.
3. **Human-approved repairs** (never destructive): draft updates, link suggestions, merge
   plans, owner proposals, supersede notes — applied *as the approving user*, never silently
   by the app.
4. **Rovo agent "GroundTruth"**: "How healthy is this space?" / "What contradicts ADR-014?" /
   "Draft a fix for GT-102" — always answers with evidence, states coverage limits, and
   treats writes as explicit proposals.
5. **MCP server** (`rovo:mcp`): six tools (health_score, list_findings, get_finding,
   staleness_report, find_contradictions, orphan_work) so ANY external agent can check
   context before answering — plus an open-source **SKILL.md** ("agents should GroundTruth
   their context first").
6. **Teamwork Graph enrichment** behind a canary with automatic REST fallback: the audit
   never depends on TWG being available; the dashboard shows which mode is active.

**Design law:** the model describes, code decides. Detectors are deterministic, pure,
unit-tested functions (79 tests, `node --test`); a pre-registered benchmark
(40 seeded defects + clean controls, committed before the first scored run) measures
precision/recall/F1 — shipped numbers are the measured ones, including the owner detector's
honest "validated by unit tests" caveat.

**Non-negotiables:** evidence or it didn't happen · never destructive · degrades gracefully ·
zero hardcoded demo paths — the app runs its real algorithms on whatever site it's installed on.

## How it meets the technology requirement
Built on **Atlassian Forge** (Node.js 24 runtime, UI Kit, scheduled triggers, Forge SQL +
KVS) and integrates with:
- **Jira** (REST v3: JQL search, issue links, comments, users — audit reads + approved writes)
- **Confluence** (REST v2 pages/spaces + v1 CQL search/labels — audit reads + approved writes)
- **Rovo** (rovo:agent module with 9 `action` modules + rovo:skill) — bonus **Best Agents**
- **Rovo MCP** (rovo:mcp module exposing 6 tools) — bonus **Best app with Atlassian MCP**
- **Teamwork Graph** (curated GraphQL via `requestTeamworkGraph` with canary + fallback) —
  bonus **Best apps with Teamwork Graph integration**

Manifest modules: `jira:projectPage`, `jira:issuePanel`, `macro` (confluence),
`action` ×9, `rovo:agent`, `rovo:mcp`, `rovo:skill`, `sql`, `scheduledTrigger` ×2,
UI Kit `render: native` resolvers.

## Bonus prize write-ups

### Best Agents (Rovo/Assignable agents)
`rovo:agent` **GroundTruth** with 5 conversation starters, prompt loaded from a resource
file, backed by 9 action modules: 6 GET reads (health, findings, evidence, staleness report,
contradictions, orphans), 1 GET suggestions, and 2 human-confirmed writes
(CREATE repair proposal / UPDATE finding status). A reusable `rovo:skill` ("context-first",
`skills/context-first/SKILL.md`) teaches any other agent to check context health before
answering. The agent prompt enforces evidence-grounding, ≤120-word answers, coverage
honesty, and prohibition on unsanctioned writes.

### Best app with Atlassian MCP
One `rovo:mcp` module exposes 6 read tools to Rovo Studio / third-party MCP clients.
`skills/context-first/SKILL.md` ships as the open-source skill file for third-party agents,
and `docs/INSTALL.md §5` includes the enablement path (Apps → Connected apps) and an
example call. The same action functions power Rovo Chat and MCP — one contract, two surfaces.

### Best apps with Teamwork Graph integration
`src/adapters/twgClient.js` consumes curated Teamwork-Graph GraphQL (issue→page and
issue→issue edges) per issue during audits, gated by a `__typename` canary cached in KVS.
Edges feed the orphan detector's context-degree count (fewer false "orphans" when TWG has
the relationship) — and when TWG is unavailable (org-admin consent declined, EAP limits),
the audit falls back to REST-derived edges automatically and the dashboard shows a
"TWG fallback (REST)" chip. A `manifest-nograph.yml` variant ships for sites that cannot
install graph-scoped apps. *(If distribution blocks graph scopes for the shared link, the
no-graph variant is used and the TWG bonus is dropped — core unaffected.)*

## Testing instructions (judges)
See docs/INSTALL.md (pasted into Devpost): install from the sharing link on Jira +
Confluence (~2 min) → open any project → **Context Health** → **Audit now** → click a
finding → evidence drawer → Draft repair → Approve. Optional: seed script for the demo
story, Rovo chat, MCP tools.

## Video checklist
- [ ] < 5:00, public YouTube link on Devpost
- [ ] Storyboard per docs/DEMO-SCRIPT.md (incident cold open → tour → repair loop →
      Rovo → MCP → Validation tab with measured numbers → install link)
- [ ] No third-party trademarks/copyrighted music; English captions
