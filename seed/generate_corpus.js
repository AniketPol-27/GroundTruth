'use strict';
/**
 * Deterministic pre-registered corpus generator (spec §11.1 pre-registration protocol).
 * Emits:
 *   test/fixtures/corpus.json      — 40 seeded defects + clean controls (fixed NOW)
 *   seed/expected_findings.json    — expected finding per seed_key (committed BEFORE first scored run)
 *
 * Determinism: fixed NOW, no RNG — byte-identical output on every run.
 * Run: node seed/generate_corpus.js
 */
const fs = require('fs');
const path = require('path');

const NOW = '2026-12-20T00:00:00Z'; // fixed — do not change after pre-registration
const daysAgo = (n) => new Date(new Date(NOW).getTime() - n * 86400000).toISOString();
const daysAfterNow = (n) => new Date(new Date(NOW).getTime() + n * 86400000).toISOString();

const pages = [];
const issues = [];
const sources = [];
const expected = [];

let seq = 0;
const pageId = () => `pg${String(++seq).padStart(3, '0')}`;

// ── S2 seeds: 10 stale pages (D1) ────────────────────────────────────────────────────
const STALE_SPECS = [
  { id: 'ST-01', label: ['runbook'], age: 220, churn: 12, gap: 90, sev: 'S1' },
  { id: 'ST-02', label: [], age: 240, churn: 10, gap: 70, sev: 'S2' },
  { id: 'ST-03', label: ['adr'], age: 200, churn: 8, gap: 60, sev: 'S1' },
  { id: 'ST-04', label: [], age: 260, churn: 6, gap: 45, sev: 'S2' },
  { id: 'ST-05', label: ['onboarding'], age: 180, churn: 7, gap: 50, sev: 'S1' },
  { id: 'ST-06', label: [], age: 200, churn: 8, gap: 50, sev: 'S2' },
  { id: 'ST-07', label: ['decision'], age: 190, churn: 6, gap: 40, sev: 'S1' },
  { id: 'ST-08', label: [], age: 180, churn: 6, gap: 60, inbound: 6, sev: 'S2' },
  { id: 'ST-09', label: ['runbook'], age: 170, churn: 8, gap: 45, sev: 'S1' },
  { id: 'ST-10', label: [], age: 160, churn: 10, gap: 55, sev: 'S2' },
];
for (const s of STALE_SPECS) {
  const id = pageId();
  const lastModified = daysAgo(s.age);
  pages.push({
    pageId: id,
    title: `${s.id} Stale page ${id}`,
    spaceId: 'BENCH',
    lastModified,
    version: 3,
    labels: s.label,
    text: `Operations procedure for the seeded service ${id}. This page describes the weekly maintenance task.`,
    url: `https://bench.invalid/wiki/pages/${id}`,
    inboundLinks: s.inbound || 3,
    issues: Array.from({ length: s.churn }, (_, i) => ({
      key: `${id}-I${i}`,
      resolvedAt: daysAgo(s.age - Math.round((s.gap * (i + 1)) / s.churn)),
      open: false,
      priority: 'Medium',
      url: `https://bench.invalid/browse/${id}-I${i}`,
    })),
  });
  expected.push({ seed_key: s.id, type: 'staleness', severity: s.sev, subject_refs: [id] });
}

// ── Controls: 10 healthy pages (must NOT fire staleness or duplicates) ───────────────
const HEALTHY_TOPICS = [
  ['Space navigation handbook', 'navigate spaces, favourites, and the space directory'],
  ['Password and MFA reset flow', 'reset your password, enrol MFA devices, recover accounts'],
  ['Meeting room booking rules', 'book rooms via calendar, capacity limits, cancellation windows'],
  ['Travel reimbursement steps', 'submit receipts, per-diem rates, approval chain for expenses'],
  ['Office building access cards', 'request badges, visitor sign-in, lost card procedure'],
  ['Standing desk adjustment guide', 'ergonomic heights, monitor arms, cable management'],
  ['Printer and scanner setup', 'driver installation, scan-to-email, toner replacement'],
  ['Coffee machine maintenance rota', 'descaling schedule, bean restocking, filter changes'],
  ['Library book loan policy', 'loan periods, renewals, late fees, reservation queue'],
  ['Bicycle parking registration', 'rack allocation, registration form, removal notice'],
];
for (let i = 0; i < 10; i++) {
  const id = pageId();
  const [title, body] = HEALTHY_TOPICS[i];
  pages.push({
    pageId: id,
    title,
    spaceId: 'BENCH',
    lastModified: daysAgo(i + 1),
    version: 2,
    labels: i < 3 ? ['runbook'] : [],
    text: `${body}. (fixture ${id})`,
    url: `https://bench.invalid/wiki/pages/${id}`,
    inboundLinks: 2,
    issues: [{ key: `${id}-H0`, resolvedAt: daysAgo(i + 3), open: false, priority: 'Low' }],
  });
}

// ── D3 seeds: 10 orphan issues ───────────────────────────────────────────────────────
const ORPHAN_SPECS = [
  { id: 'OR-01', type: 'epic', pri: 'Medium', sev: 'S1', age: 45 },
  { id: 'OR-02', type: 'task', pri: 'Highest', sev: 'S1', age: 41 },
  { id: 'OR-03', type: 'task', pri: 'High', sev: 'S1', age: 50 },
  { id: 'OR-04', type: 'story', pri: 'Medium', sev: 'S2', age: 35 },
  { id: 'OR-05', type: 'task', pri: 'Medium', sev: 'S2', age: 60 },
  { id: 'OR-06', type: 'story', pri: 'Low', sev: 'S2', age: 28 },
  { id: 'OR-07', type: 'task', pri: 'Medium', sev: 'S2', age: 90 },
  { id: 'OR-08', type: 'epic', pri: 'Low', sev: 'S1', age: 33 },
  { id: 'OR-09', type: 'story', pri: 'Medium', sev: 'S2', age: 55 },
  { id: 'OR-10', type: 'task', pri: 'Medium', sev: 'S2', age: 75 },
];
for (const s of ORPHAN_SPECS) {
  issues.push({
    key: s.id,
    url: `https://bench.invalid/browse/${s.id}`,
    summary: `Orphan seed ${s.id}: floating work item with no context`,
    issueType: s.type,
    isEpic: s.type === 'epic',
    priority: s.pri,
    open: true,
    created: daysAgo(s.age),
    updated: daysAgo(s.age),
    projectKey: 'BENCH',
    comments: [],
    issueLinks: [],
    mentionsIssueKeys: [],
    mentionsPageUrls: [],
    pageReferences: 0,
    twgEdges: 0,
  });
  expected.push({ seed_key: s.id, type: 'orphan', severity: s.sev, subject_refs: [s.id] });
}
// OR-06 (28d): orphan_score = 2.5×min(1, 28/60+0.5)=2.67 — detector fires (severity S2) ✓
// 5 controls: issues WITH edges (must not fire)
for (let i = 0; i < 5; i++) {
  issues.push({
    key: `CTL-OR-${i}`,
    url: `https://bench.invalid/browse/CTL-OR-${i}`,
    summary: `Control issue ${i} with context edges`,
    issueType: 'task',
    priority: 'Medium',
    open: true,
    created: daysAgo(40 + i),
    updated: daysAgo(2),
    projectKey: 'BENCH',
    comments: [],
    issueLinks: [{ key: `OR-0${(i % 9) + 1}` }],
    mentionsIssueKeys: [],
    mentionsPageUrls: [],
    pageReferences: 0,
    twgEdges: 0,
  });
}

// ── D2 seeds: 10 contradiction pairs ─────────────────────────────────────────────────
const CONTRA_SPECS = [
  { id: 'CT-01', a: 'We deploy on Fridays at 17:00 for the payments service.', b: 'No Friday deploys allowed for the payments service.', newer: 'b', newerAccepted: true },
  { id: 'CT-02', a: 'The SLA for incident response is 4 hours on weekdays.', b: 'The SLA for incident response is 2 hours on weekdays.', newer: 'b', newerAccepted: false },
  { id: 'CT-03', a: 'We migrate customer data on Saturdays during the quiet window.', b: 'Data migration on Saturdays is prohibited for customer records.', newer: 'b', newerAccepted: true },
  { id: 'CT-04', a: 'Deployments ship at 6am London time every release day.', b: 'Deployments never ship at 6am London time on release day.', newer: 'b', newerAccepted: false },
  { id: 'CT-05', a: 'The rollback window closes 30 minutes after each release.', b: 'The rollback window closes 90 minutes after each release.', newer: 'b', newerAccepted: false },
  { id: 'CT-06', a: 'We approve releases with one review from the platform team.', b: 'One review from the platform team is not allowed to approve releases.', newer: 'a', newerAccepted: false },
  { id: 'CT-07', a: 'Backups run nightly at 23:00 for the billing database.', b: 'Backups for the billing database must not run nightly at 23:00.', newer: 'b', newerAccepted: true },
  { id: 'CT-08', a: 'The process requires two approvers for production deploys.', b: 'Production deploys on the process do not require two approvers.', newer: 'b', newerAccepted: false },
  { id: 'CT-09', a: 'We rotate credentials every 180 days for the payments vault.', b: 'Credentials rotation every 180 days is forbidden for the payments vault.', newer: 'b', newerAccepted: true },
  { id: 'CT-10', a: 'Support duty covers the weekend for tier-1 alerts.', b: 'Support duty does not cover the weekend for tier-1 alerts.', newer: 'b', newerAccepted: false },
];
let pseq = 900;
for (const s of CONTRA_SPECS) {
  const aId = `pg${++pseq}`;
  const bId = `pg${++pseq}`;
  const tsA = daysAgo(120);
  const tsB = s.newer === 'b' ? daysAgo(30) : daysAgo(150);
  const bodyA = `${s.a}\nOwner notes: ${s.id} source A.`;
  const bodyB = `${s.b}\nDecision record for ${s.id} source B.`;
  pages.push({ pageId: aId, title: `${s.id} Source A`, spaceId: 'BENCH', lastModified: tsA, version: 1, labels: [], text: bodyA, url: `https://bench.invalid/wiki/pages/${aId}`, inboundLinks: 1, issues: [] });
  pages.push({ pageId: bId, title: `${s.id} Source B`, spaceId: 'BENCH', lastModified: tsB, version: 2, labels: s.newerAccepted ? ['adr', 'decision'] : [], text: bodyB, url: `https://bench.invalid/wiki/pages/${bId}`, inboundLinks: 2, issues: [] });
  sources.push({ source_kind: 'page', source_ref: aId, title: `${s.id} Source A`, text: bodyA, url: `https://bench.invalid/wiki/pages/${aId}`, ts: tsA, labels: [], inboundLinks: 1, scope_type: 'space', scope_id: 'BENCH', accepted: false });
  sources.push({ source_kind: 'page', source_ref: bId, title: `${s.id} Source B`, text: bodyB, url: `https://bench.invalid/wiki/pages/${bId}`, ts: tsB, labels: s.newerAccepted ? ['adr', 'decision'] : [], inboundLinks: 2, scope_type: 'space', scope_id: 'BENCH', accepted: Boolean(s.newerAccepted) });
  expected.push({
    seed_key: s.id, type: 'contradiction', severity: 'S1',
    subject_refs: [aId, bId],
    winner: s.newer === 'b' ? bId : aId,
  });
}
// 5 controls: similar-but-complementary pairs that must NOT fire
const CONTRA_CONTROLS = [
  ['Deployments of the payments service happen Friday evening at 17:00 using the blue-green pattern.', 'Canary checks precede the weekend rollout for the payments platform; Friday slots are reserved for verification.'],
  ['The SLA for incident response is 4 hours on weekdays.', 'Incident response weekdays start counting from the first page to the on-call rota.'],
  ['We rotate credentials every 180 days for the payments vault.', 'The payments vault rotation schedule is automated and audited by the security team.'],
  ['Backups run nightly at 23:00 for the billing database.', 'Restore drills for the billing database happen each month with signed attestation.'],
  ['The rollback window closes 30 minutes after each release.', 'Postmortems after any release are filed within 48 hours by the incident commander.'],
];
for (const [i, [ta, tb]] of CONTRA_CONTROLS.entries()) {
  const aId = `pg${++pseq}`;
  const bId = `pg${++pseq}`;
  pages.push({ pageId: aId, title: `CT-CTL-${i} A`, spaceId: 'BENCH', lastModified: daysAgo(60), version: 1, labels: [], text: ta, url: `u`, inboundLinks: 1, issues: [] });
  pages.push({ pageId: bId, title: `CT-CTL-${i} B`, spaceId: 'BENCH', lastModified: daysAgo(20), version: 1, labels: [], text: tb, url: `u`, inboundLinks: 1, issues: [] });
  sources.push({ source_kind: 'page', source_ref: aId, title: `CT-CTL-${i} A`, text: ta, url: 'u', ts: daysAgo(60), labels: [], inboundLinks: 1, scope_type: 'space', scope_id: 'BENCH' });
  sources.push({ source_kind: 'page', source_ref: bId, title: `CT-CTL-${i} B`, text: tb, url: 'u', ts: daysAgo(20), labels: [], inboundLinks: 1, scope_type: 'space', scope_id: 'BENCH' });
}

// ── D4 seeds: 10 duplicate pairs ─────────────────────────────────────────────────────
const DUP_BODY = (topic) => `${topic} guide. Setup: install the agent, configure the token, connect the workspace. Verification: run the health check, confirm the dashboard shows connected. Troubleshooting: rotate the token and retry the connection if the agent fails.`;
const DUP_TOPICS = [
  'Authentication setup', 'Billing integration', 'Incident response', 'Onboarding checklist',
  'Data retention policy', 'Release management', 'Monitoring setup', 'Access requests',
  'Backup procedures', 'Vendor review process',
];
for (const [i, topic] of DUP_TOPICS.entries()) {
  const aId = `pg${++pseq}`;
  const bId = `pg${++pseq}`;
  pages.push({ pageId: aId, title: `${topic} Guide`, spaceId: 'BENCH', lastModified: daysAgo(40), version: 2, labels: [], text: DUP_BODY(topic), url: `https://bench.invalid/wiki/pages/${aId}`, inboundLinks: 3, issues: [] });
  pages.push({ pageId: bId, title: `${topic} How-to`, spaceId: 'BENCH', lastModified: daysAgo(15), version: 1, labels: [], text: DUP_BODY(topic), url: `https://bench.invalid/wiki/pages/${bId}`, inboundLinks: 1, issues: [] });
  expected.push({ seed_key: `DP-${String(i + 1).padStart(2, '0')}`, type: 'duplicate', severity: 'S3', subject_refs: [aId, bId], canonical: aId });
}
// 5 controls: similar topic word but complementary content (cosine must stay < 0.42)
const CHANGELOG_BODIES = [
  'Changelog: v4 shipped routing fix for long paths. v3 patched timeout handling on cold starts. v2 added a retry queue. v1 imported historical entries.',
  'Changelog: v4 fixed pagination on large lists. v3 upgraded the export scheduler. v2 moved attachments to cold storage. v1 migrated legacy records.',
  'Changelog: v4 introduced rate limiting. v3 fixed the webhook signature bug. v2 split the worker pool. v1 onboarded the first two tenants.',
  'Changelog: v4 added dark mode. v3 rewrote the search indexer. v2 replaced the polling loop with events. v1 archived the old tables.',
  'Changelog: v4 shipped multi-region failover. v3 trimmed the bootstrap time. v2 hardened the key rotation job. v1 dumped the original dataset.',
];
for (const [i, topic] of DUP_TOPICS.slice(0, 5).entries()) {
  const aId = `pg${++pseq}`;
  const bId = `pg${++pseq}`;
  pages.push({ pageId: aId, title: `${topic} Guide`, spaceId: 'BENCH', lastModified: daysAgo(40), version: 2, labels: [], text: DUP_BODY(topic), url: 'u', inboundLinks: 3, issues: [] });
  pages.push({
    pageId: bId, title: `${topic} Changelog`, spaceId: 'BENCH', lastModified: daysAgo(10), version: 5, labels: [],
    text: CHANGELOG_BODIES[i],
    url: 'u', inboundLinks: 1, issues: [],
  });
}

fs.writeFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'corpus.json'), JSON.stringify({ now: NOW, pages, issues, sources }, null, 2));
fs.writeFileSync(path.join(__dirname, '..', 'seed', 'expected_findings.json'), JSON.stringify({ registered_at: NOW, cases: expected }, null, 2));
console.log(`corpus: ${pages.length} pages, ${issues.length} issues, ${sources.length} sources; expected: ${expected.length} cases`);
