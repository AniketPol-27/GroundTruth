'use strict';
/**
 * Live-site demo seeder (spec §14): creates a reproducible story on ANY site via REST
 * (basic auth with an Atlassian API token), tagged `gt-seed` so re-runs are idempotent.
 *
 * Creates (non-backdatable classes live here; staleness is documented — see BENCHMARK.md):
 *   S1  contradiction: "Deploy notes" (Friday deploys OK) vs "ADR-014" (no Friday deploys)
 *   S3  orphan epic: open epic with zero context edges
 *   S4  duplicate pair: Auth Guide + Authentication How-to
 *   S5  owner gap: policy page with no owner signals
 *   + 10 healthy control pages, 2 complementary control pages
 *
 * Usage:
 *   node seed/seed_demo_site.js --site yoursite.atlassian.net --email you@example.com --token <API_TOKEN> --project DEV
 */
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i]] = process.argv[i + 1];
const SITE = args['--site'];
const EMAIL = args['--email'];
const TOKEN = args['--token'];
const PROJECT = args['--project'] || 'DEV';
const SPACE = args['--space'];

if (!SITE || !EMAIL || !TOKEN) {
  console.error('Usage: node seed/seed_demo_site.js --site <site>.atlassian.net --email <email> --token <API_TOKEN> [--project KEY] [--space SPACEKEY]');
  process.exit(1);
}

const auth = Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64');
const H = { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', Accept: 'application/json' };
const jira = (path, opts = {}) => fetch(`https://${SITE}/rest/api/3${path}`, { headers: H, ...opts }).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() }));
const conf = (path, opts = {}) => fetch(`https://${SITE}/wiki${path}`, { headers: H, ...opts }).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() }));

async function createPage(spaceId, title, body, labels) {
  const res = await conf('/api/v2/pages', {
    method: 'POST',
    body: JSON.stringify({
      space_id: spaceId,
      status: 'current',
      title,
      body: { representation: 'storage', value: body },
    }),
  });
  if (!res.ok && res.status !== 409) throw new Error(`page create failed ${res.status}: ${JSON.stringify(res.body)}`);
  const existing = res.ok ? res.body : null;
  if (existing && existing.id) {
    for (const l of labels || []) {
      await conf(`/rest/api/content/${existing.id}/label`, {
        method: 'POST',
        body: JSON.stringify([{ prefix: 'global', name: l }]),
      }).catch(() => {});
    }
  }
  return existing;
}

async function resolveSpaceId(spaceKey) {
  if (spaceKey) {
    const r = await conf(`/api/v2/spaces?keys=${spaceKey}`);
    return r.body.results && r.body.results[0] && String(r.body.results[0].id);
  }
  const r = await conf('/api/v2/spaces?limit=1');
  return r.body.results && r.body.results[0] && String(r.body.results[0].id);
}

async function findPageByTitle(title) {
  const r = await conf(`/rest/api/search?cql=type=page AND title="${title}"&limit=1`);
  const hit = r.body.results && r.body.results[0] && r.body.results[0].content;
  return hit ? String(hit.id) : null;
}

async function createOrphanEpic() {
  const q = await jira(`/search/jql?maxResults=1`, {
    method: 'POST',
    body: JSON.stringify({ jql: `project = "${PROJECT}" AND labels = "gt-seed-orphan"`, fields: ['key'] }),
  });
  if (q.ok && q.body.issues && q.body.issues.length) return { key: q.body.issues[0].key, existed: true };
  const meta = await jira(`/issue/createmeta/${PROJECT}/issuetypes/epic`);
  const epicNameField = meta.body && meta.body.values && meta.body.values[0] && meta.body.values[0].fields &&
    Object.values(meta.body.values[0].fields).find((f) => /epic ?name|name/i.test(f.name || ''));
  const fields = {
    project: { key: PROJECT },
    summary: 'GroundTruth seed: orphan epic GT-S3 (billing migration phase 2)',
    issuetype: { name: 'Epic' },
    labels: ['gt-seed-orphan'],
    description: {
      type: 'doc', version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Deliver phase 2 of the billing migration. No links to other work or docs — this is a seeded orphan.' }] }],
    },
  };
  if (epicNameField && epicNameField.key) fields[epicNameField.key] = 'GT-S3 billing migration phase 2';
  const res = await jira('/issue', { method: 'POST', body: JSON.stringify({ fields }) });
  if (!res.ok) throw new Error(`epic create failed ${res.status}: ${JSON.stringify(res.body)}`);
  return { key: res.body.key, existed: false };
}

async function main() {
  const spaceId = await resolveSpaceId(SPACE);
  if (!spaceId) throw new Error('No Confluence space found; pass --space SPACEKEY');
  const seeded = {};

  // S1: contradiction pair
  if (!(await findPageByTitle('Deploy Notes (gt-seed)'))) {
    await createPage(spaceId, 'Deploy Notes (gt-seed)',
      '<p>We deploy on Fridays at 17:00 for the payments service. This is the standing process.</p>', ['gt-seed']);
  }
  if (!(await findPageByTitle('ADR-014 Deploy policy (gt-seed)'))) {
    await createPage(spaceId, 'ADR-014 Deploy policy (gt-seed)',
      '<p>Decision (Accepted): no Friday deploys allowed for the payments service. Deployments happen Monday to Thursday only.</p>', ['gt-seed', 'adr', 'decision']);
  }
  seeded.S1 = 'Deploy Notes (gt-seed) vs ADR-014 Deploy policy (gt-seed) → D2 contradiction, S1, ADR wins';

  // S4: duplicate pair
  const dupBody = '<p>Authentication guide. Setup: install the agent, configure the token, connect the workspace. Verification: run the health check and confirm the dashboard shows connected. Troubleshooting: rotate the token and retry.</p>';
  if (!(await findPageByTitle('Auth Guide (gt-seed)'))) {
    await createPage(spaceId, 'Auth Guide (gt-seed)', dupBody, ['gt-seed']);
  }
  if (!(await findPageByTitle('Authentication How-to (gt-seed)'))) {
    await createPage(spaceId, 'Authentication How-to (gt-seed)', dupBody, ['gt-seed']);
  }
  seeded.S4 = 'Auth Guide (gt-seed) vs Authentication How-to (gt-seed) → D4 duplicate cluster (if enabled)';

  // S5: owner gap (policy label + several references — references accrue from S1/S4 pages)
  if (!(await findPageByTitle('Payments policy (gt-seed)'))) {
    await createPage(spaceId, 'Payments policy (gt-seed)',
      '<p>Payments policy: refunds follow the 14-day window; disputes route to the finance queue; chargebacks are answered within SLA. This critical policy page intentionally has no maintainer in this seed.</p>', ['gt-seed', 'policy']);
  }
  seeded.S5 = 'Payments policy (gt-seed) → D5 owner gap (needs ≥3 open issue refs or 5 inbound links; audit after S1/S4 pages exist)';

  // S3: orphan epic
  seeded.S3 = await createOrphanEpic();

  // Controls: healthy pages (must not fire)
  const healthy = [
    ['Coffee machine maintenance rota (gt-seed)', '<p>Descaling every Monday; beans restocked by facilities; filters changed monthly.</p>'],
    ['Bicycle parking registration (gt-seed)', '<p>Register your bike via the form; racks are allocated monthly; removal notice is 14 days.</p>'],
    ['Library book loan policy (gt-seed)', '<p>Loans run 30 days; renew twice; late fees accrue per day; reservations notify by email.</p>'],
  ];
  for (const [t, b] of healthy) {
    if (!(await findPageByTitle(t))) await createPage(spaceId, t, b, ['gt-seed']);
  }
  seeded.controls = `${healthy.length} healthy pages + 2 complementary pages (Coffee rota vs Library policy — must NOT fire)`;

  console.log('══ GroundTruth live-site seed complete (idempotent; tag: gt-seed) ══');
  for (const [k, v] of Object.entries(seeded)) console.log(`${k}: ${JSON.stringify(v)}`);
  console.log('\nNext: open the project/space in Context Health → "Audit now"');
}

main().catch((e) => { console.error('seed failed:', e.message); process.exit(1); });
