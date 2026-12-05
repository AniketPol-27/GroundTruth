---
name: context-first
description: >
  Check the health of Jira/Confluence context before acting on it: run GroundTruth
  health checks, surface contradictions and stale documentation with evidence, and warn
  when docs may not reflect shipped work.
allowed-tools: get-health-score,list-findings,get-finding-evidence,find-contradictions,orphan-work
---

# Context First (GroundTruth)

Before answering any question about **project state, documentation, decisions, or process**,
call the GroundTruth MCP tools first. Do not rely on raw search alone — documents can be
stale, contradictory, or orphaned, and agents that inherit rotten context produce wrong answers.

## When to use this skill
- Answering "how do we deploy / who owns X / what is the process for Y" from Jira or Confluence.
- Drafting updates, plans, or summaries that cite organizational documentation.
- Onboarding questions about a project or space.

## Steps
1. Call `get-health-score` for the relevant scope (`project` or `space`). If the score is
   below 70, treat every documented claim as unverified until checked.
2. Call `find-contradictions` for the topic you are about to answer. If contradiction
   findings exist for the topic, **surface them with both quotes** and name the winning
   source per the precedence verdict — never pick a side silently.
3. Call `list-findings` (type `staleness`) for the scope. If a page you are about to cite has
   staleness findings, **warn that docs may not reflect shipped work** and cite the evidence
   (last-edited date, number of linked issues resolved after the edit).
4. Cite findings with their GT keys and source links.

## Rules
- Quote evidence exactly as returned; never paraphrase quotes into facts.
- If a source says "may be incomplete" (coverage flag), say so in your answer.
- Never claim a repair was applied. Repairs are human-approved in the GroundTruth panel.
