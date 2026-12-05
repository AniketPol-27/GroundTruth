'use strict';
/**
 * Model layer adapter (FLOW D5) — OPT-IN, DEFAULT OFF, BUDGET-CAPPED.
 *
 * The spec (§6 model layer) assumed free Rovo model calls; reality (verified 2026-12):
 * Forge LLMs = `llm` module + @forge/llm chat() — billable, no free tier. Therefore:
 *  - Every call is gated by `cfg:llm.enabled` (KVS, default FALSE) and per-action budgets.
 *  - `@forge/llm` is required lazily so a missing package/module degrades to a canary
 *    failure, never a crash.
 *  - The shipped default NEVER calls the LLM APIs (zero cost, hackathon-compliant).
 * Enabling: npm i @forge/llm + add the `llm` module to manifest.yml + set cfg:llm.enabled=true
 * (see docs/INSTALL.md §"Enabling AI enrichment").
 */

const { kvs } = require('@forge/kvs');
const { budgets } = require('../orchestrate/budgets');

class LlmNotEnabledError extends Error {
  constructor(msg) {
    super(msg || 'LLM layer is not enabled on this site (cfg:llm.enabled=false or llm module missing)');
    this.name = 'LlmNotEnabledError';
  }
}

let llmModule = null;
let llmProbed = false;

function probeLlm() {
  if (llmProbed) return llmModule;
  llmProbed = true;
  try {
    // Lazy CJS require: safe at runtime; if the package is not installed this throws
    // and the canary marks the model layer unavailable.
    // eslint-disable-next-line global-require
    llmModule = require('@forge/llm');
  } catch (e) {
    llmModule = null;
  }
  return llmModule;
}

async function isLlmEnabled() {
  try {
    const raw = await kvs.get('cfg:llm');
    const cfg = raw === null || raw === undefined ? null : (typeof raw === 'string' ? JSON.parse(raw) : raw);
    return Boolean(cfg && cfg.enabled) && Boolean(probeLlm());
  } catch (e) {
    return false;
  }
}

/** Single choke point for all model calls: enabled-gate + budget + JSON repair. */
async function callLlm(action, prompt, { maxTokens = 1024 } = {}) {
  if (!(await isLlmEnabled())) throw new LlmNotEnabledError();
  if (!budgets.trySpend(action)) throw new Error(`Budget exhausted for ${action}`);
  const { chat } = probeLlm();
  const response = await chat({
    model: 'claude-sonnet-4-5-20250929',
    messages: [{ role: 'user', content: prompt }],
    maxTokens,
  });
  const text = response && response.content
    ? response.content.map((c) => (c.text || '')).join('')
    : String(response || '');
  return text;
}

/** Parse the model's JSON, tolerating code fences and leading prose (spec R6). */
function parseJsonLoose(text) {
  if (!text) throw new Error('Empty model response');
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = Math.min(...['{', '['].map((c) => {
    const i = candidate.indexOf(c);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  }));
  const sliced = start === Number.MAX_SAFE_INTEGER ? candidate : candidate.slice(start);
  const lastBrace = Math.max(sliced.lastIndexOf('}'), sliced.lastIndexOf(']'));
  return JSON.parse(sliced.slice(0, lastBrace + 1));
}

const EXTRACT_CLAIMS_PROMPT = (title, text) => `You extract atomic factual claims from an Atlassian document.

Document title: ${title}
Document text (may be truncated):
"""
${text}
"""

Return ONLY JSON: {"claims":[{"id":"c1","subject":"2-4 lowercase topic words","predicate":"assert","value":"the concrete value or null","polarity":"positive|negative","value_class":"weekday|time|date|number|null","temporal_scope":"current|past","quote":"EXACT verbatim quote from the document (>=8 words)"}]}
Rules: max 25 claims; each quote MUST be copied exactly from the document (no paraphrase); skip opinions and smalltalk; mark past-tense statements ("we used to") with temporal_scope "past".`;

async function extractClaims(src) {
  const text = await callLlm('extractClaims', EXTRACT_CLAIMS_PROMPT(src.title, (src.text || '').slice(0, 8000)), { maxTokens: 1500 });
  const parsed = parseJsonLoose(text);
  return (parsed.claims || []).slice(0, 25);
}

const JUDGE_CONTRADICTION_PROMPT = (a, b) => `You judge whether two statements from an organization's docs contradict each other.

Statement A (source: ${a.src.title}): "${a.quote}"
Statement B (source: ${b.src.title}): "${b.quote}"

Return ONLY JSON: {"verdict":"contradicts|entails|neutral","confidence":0.0-1.0,"reason":"one sentence","disagreeing_span_a":"EXACT substring of statement A that conflicts","disagreeing_span_b":"EXACT substring of statement B that conflicts"}
Rules: contradiction means both cannot be true at the same time in the same context; past-vs-present ("we used to") is temporal context, not contradiction; spans MUST be exact substrings of the respective statements.`;

async function judgeContradiction(claimA, claimB) {
  const text = await callLlm('judgeContradiction', JUDGE_CONTRADICTION_PROMPT(claimA, claimB), { maxTokens: 400 });
  return parseJsonLoose(text);
}

const JUDGE_DUPLICATE_PROMPT = (aTitle, aExcerpt, bTitle, bExcerpt) => `You judge whether two Confluence pages are redundant copies of the same knowledge.

Page A: ${aTitle}
"${aExcerpt}"

Page B: ${bTitle}
"${bExcerpt}"

Return ONLY JSON: {"verdict":"redundant|complementary|distinct","confidence":0.0-1.0,"overlap_summary":"one sentence","suggested_canonical":"A"|"B"}
Rules: redundant = same knowledge duplicated; complementary = same topic but different non-overlapping content (e.g. guide vs changelog); distinct = unrelated.`;

async function judgeDuplicate(pageA, pageB) {
  const text = await callLlm('judgeDuplicate', JUDGE_DUPLICATE_PROMPT(
    pageA.title, (pageA.text || '').slice(0, 600),
    pageB.title, (pageB.text || '').slice(0, 600),
  ), { maxTokens: 300 });
  return parseJsonLoose(text);
}

const SEMANTIC_STALENESS_PROMPT = (title, text, outcomes) => `You identify outdated claims in a document given newer work-item outcomes.

Document: ${title}
"""
${text.slice(0, 6000)}
"""

Linked issues resolved AFTER the document was last edited:
${outcomes.map((o) => `- ${o.key}: ${o.summary || ''} (resolved ${o.resolvedAt})`).join('\n')}

Return ONLY JSON: {"outdated_claims":[{"quote":"EXACT verbatim quote from the document","why":"one sentence referencing the issue outcomes"}]}
Rules: max 5 claims; quotes MUST be exact substrings; if nothing appears outdated return {"outdated_claims":[]}.`;

async function semanticStaleness(page, outcomes) {
  const text = await callLlm('semanticStaleness', SEMANTIC_STALENESS_PROMPT(page.title, page.text || '', outcomes), { maxTokens: 800 });
  return parseJsonLoose(text);
}

const DRAFT_REPAIR_PROMPT = (finding) => `You draft a PROPOSED replacement text for a documentation defect. Nothing is applied automatically; a human must approve.

Finding: ${JSON.stringify(finding.evidence.summary)} (${f.findingType || finding.type}, severity ${finding.severity})
Evidence: ${JSON.stringify(finding.evidence.quotes && finding.evidence.quotes.map((q) => q.quote))}

Return ONLY JSON: {"draft_markdown":"proposed replacement text in markdown","rationale":"one sentence","assumptions":["any assumption made"]}`;

async function draftRepair(finding) {
  const text = await callLlm('draftRepair', DRAFT_REPAIR_PROMPT(finding), { maxTokens: 900 });
  return parseJsonLoose(text);
}

const SUGGEST_LINKS_PROMPT = (issue, candidates) => `You suggest up to 3 context links for an orphan work item.

Orphan issue: ${issue.key} — ${issue.summary}
Candidate neighbors:
${candidates.map((c) => `- ${c.key || c.pageId}: ${c.title || c.summary}`).join('\n')}

Return ONLY JSON: {"suggestions":[{"ref":"key or pageId","rationale":"one sentence why this links","confidence":0.0-1.0}]}`;

async function suggestLinks(issue, candidates) {
  const text = await callLlm('suggestLinks', SUGGEST_LINKS_PROMPT(issue, candidates.slice(0, 12)), { maxTokens: 500 });
  return parseJsonLoose(text);
}

module.exports = {
  LlmNotEnabledError,
  isLlmEnabled,
  callLlm,
  parseJsonLoose,
  extractClaims,
  judgeContradiction,
  judgeDuplicate,
  semanticStaleness,
  draftRepair,
  suggestLinks,
};
