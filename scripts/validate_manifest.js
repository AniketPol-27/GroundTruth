/**
 * Offline manifest validation against the @forge/manifest JSON schema (no Forge login needed).
 * Usage: node scripts/validate_manifest.js [path/to/manifest.yml]
 *        (defaults to manifest.yml; also validates manifest-nograph.yml in CI)
 *
 * Note: the currently published @forge/manifest schema does not yet carry the `app.rovo`
 * block (announced 2026-10-23, enforced 2027-01-05). Our manifest ships without it for now
 * (FLOW.md §1 F8), so plain ajv validation is exact. If `app.rovo` is ever uncommented in
 * manifest.yml, this script will report it as an extra property — that is expected and safe
 * until Forge CLI lint starts enforcing it.
 */
const fs = require('fs');
const path = require('path');
const yaml = requirejsYaml();

function requirejsYaml() {
  // @forge/cli bundles js-yaml; use it without adding another dependency.
  try {
    return require('js-yaml');
  } catch (e) {
    console.error('js-yaml not found — run `npm install` first.');
    process.exit(2);
  }
}

const Ajv = require('ajv').default;
const schemaPath = path.join(__dirname, '..', 'node_modules', '@forge', 'manifest', 'out', 'schema', 'manifest-schema.json');
const manifestPath = path.join(__dirname, '..', 'manifest.yml');

const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
const manifestArg = process.argv[2] || 'manifest.yml';
const manifestFile = path.join(__dirname, '..', manifestArg);
const manifest = yaml.load(fs.readFileSync(manifestFile, 'utf8'));

const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
const validate = ajv.compile(schema);
const ok = validate(manifest);

if (!ok) {
  console.error('✗ manifest.yml FAILED schema validation:');
  for (const err of validate.errors) {
    console.error(`  - ${err.instancePath || '/'} ${err.message}`);
  }
  process.exit(1);
}

// Cross-module referential checks that ajv cannot express.
const problems = [];
const modules = manifest.modules || {};
const fnKeys = new Set((modules.function || []).map((f) => f.key));
const actionKeys = new Set((modules.action || []).map((a) => a.key));
const resKeys = new Set((manifest.resources || []).map((r) => r.key));

const refFn = [
  ...Object.entries(modules).flatMap(([k, arr]) => {
    if (!Array.isArray(arr)) return [];
    return arr.flatMap((m) => {
      const refs = [];
      if (m.function) refs.push(m.function);
      if (m.resolver && m.resolver.function) refs.push(m.resolver.function);
      if (m.config && m.config.function) refs.push(m.config.function);
      return refs;
    });
  }),
];
for (const f of refFn) if (!fnKeys.has(f)) problems.push(`module references undefined function key "${f}"`);

for (const [name, mod] of Object.entries(modules)) {
  if (!Array.isArray(mod)) continue;
  for (const m of mod) {
    if (m.resource) {
      const base = m.resource.split('/')[0];
      if (!resKeys.has(base)) problems.push(`${name} "${m.key}" references undefined resource "${m.resource}"`);
    }
  }
}

const agent = (modules['rovo:agent'] || [])[0];
if (agent) {
  for (const a of agent.actions || []) if (!actionKeys.has(a)) problems.push(`rovo:agent references undefined action "${a}"`);
  if (!agent.prompt.startsWith('resource:')) {
    const resKey = agent.prompt.split(';')[0].replace('resource:', '');
    if (!resKeys.has(resKey)) problems.push(`rovo:agent prompt references undefined resource "${resKey}"`);
  }
}
const mcp = (modules['rovo:mcp'] || [])[0];
if (mcp) {
  for (const t of mcp.tools || []) if (!actionKeys.has(t)) problems.push(`rovo:mcp references undefined action "${t}"`);
}
for (const s of modules.scheduledTrigger || []) if (!fnKeys.has(s.function)) problems.push(`scheduledTrigger "${s.key}" references undefined function "${s.function}"`);
for (const sk of modules['rovo:skill'] || []) {
  const skillMd = path.join(__dirname, '..', sk.source.dir, 'SKILL.md');
  if (!fs.existsSync(skillMd)) problems.push(`rovo:skill "${sk.key}" missing ${sk.source.dir}/SKILL.md`);
}
for (const [verb, mod] of [['GET', 'action']]) {
  for (const a of modules[mod] || []) {
    if (a.description && a.description.length > 255) problems.push(`action "${a.key}" description >255 chars (${a.description.length})`);
  }
}

if (problems.length) {
  console.error('✗ manifest.yml FAILED cross-module checks:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

console.log('✓ manifest.yml schema + cross-module checks passed');
