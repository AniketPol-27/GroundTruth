import React, { useState, useEffect, useCallback } from 'react';
import ForgeReconciler, {
  Text, Heading, Stack, Inline, Button, DynamicTable, Lozenge, ProgressBar,
  SectionMessage, Spinner, Tabs, TabList, Tab, TabPanel, Modal, ModalTransition,
  ModalHeader, ModalBody, ModalFooter, Box, Select, Toggle, Link, xcss,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

const SEV_LOZENGES = { S1: 'removed', S2: 'inprogress', S3: 'moved', S4: 'default' };
const TYPE_LABELS = {
  staleness: 'Staleness drift', contradiction: 'Contradiction', orphan: 'Orphan work',
  duplicate: 'Duplicate', owner: 'Owner gap',
};

function scopeFromContext(ctx) {
  const ext = (ctx && ctx.extension) || {};
  const platform = (ctx && ctx.platform) || {};
  if (ext.issue && ext.issue.key) return { scopeType: 'project', scopeId: ext.project && ext.project.key };
  if (ext.project && ext.project.key) return { scopeType: 'project', scopeId: ext.project.key };
  const spaceId = (ext.space && ext.space.id) || (platform.space && platform.space.id) ||
    (ext.content && ext.content.id);
  if (spaceId) return { scopeType: 'space', scopeId: String(spaceId) };
  return null;
}

const Chips = ({ meta }) => {
  if (!meta) return null;
  const c = meta.canary || {};
  return (
    <Inline space="space.100" alignBlock="center">
      <Lozenge appearance="default" text={`store: ${meta.backend}`} />
      <Lozenge appearance={c.twg ? 'success' : 'new'} text={c.twg ? 'TWG ✓' : 'TWG fallback (REST)'} />
      <Lozenge appearance={c.llm ? 'success' : 'default'} text={c.llm ? 'AI enrichment on' : 'AI enrichment off'} />
    </Inline>
  );
};

const ScoreBars = ({ subscores, weights }) => {
  if (!subscores) return null;
  return (
    <Stack space="space.150">
      {Object.entries(subscores).map(([k, v]) => (
        <Inline key={k} space="space.150" alignBlock="center">
          <Box xcss={xcss({ width: '160px' })}>
            <Text>{TYPE_LABELS[k] || k} {weights && weights[k] ? ` (w ${weights[k]})` : ''}</Text>
          </Box>
          <Box xcss={xcss({ flexGrow: 1, minWidth: '200px' })}>
            <ProgressBar value={(v || 0) / 100} />
          </Box>
          <Text weight="semibold">{Math.round(v)}</Text>
        </Inline>
      ))}
    </Stack>
  );
};

const EvidenceDrawer = ({ gtKey, onClose, onChanged }) => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await invoke('getFinding', { gtKey });
    setData(res);
  }, [gtKey]);

  useEffect(() => { if (gtKey) load(); }, [gtKey, load]);

  if (!gtKey) return null;
  const f = data && data.finding;

  const act = async (name, payload) => {
    setBusy(true);
    try { await invoke(name, payload); await load(); onChanged && onChanged(); }
    catch (e) { console.error(e); }
    setBusy(false);
  };

  const draft = async () => {
    setBusy(true);
    try {
      await invoke('draftRepair', { gtKey });
      await load();
    } catch (e) { console.error(e); }
    setBusy(false);
  };

  const approve = async () => {
    const repair = data && data.repairs && data.repairs.find((r) => r.status === 'drafted');
    if (!repair) return;
    await act('approveRepair', { repairId: repair.id, gtKey, actor: 'user' });
  };

  return (
    <ModalTransition>
      {gtKey && (
        <Modal onClose={onClose} width="large">
          <ModalHeader title={f ? `${f.gtKey} · ${TYPE_LABELS[f.type] || f.type}` : gtKey} />
          <ModalBody>
            {!f && <Spinner size="large" />}
            {f && (
              <Stack space="space.200">
                <Inline space="space.100">
                  <Lozenge appearance={SEV_LOZENGES[f.severity] || 'default'} text={f.severity} />
                  <Lozenge appearance="default" text={`score ${f.score != null ? Number(f.score).toFixed(2) : '—'}`} />
                  <Lozenge appearance="default" text={f.status} />
                  <Lozenge appearance="subtle" text={`${f.subjectKind}:${f.subjectRef}`} />
                </Inline>
                <Text>{f.evidence && f.evidence.explanation}</Text>
                <Heading as="h4">Evidence</Heading>
                {f.type === 'contradiction' && f.evidence.precedence && (
                  <SectionMessage
                    appearance="warning"
                    title={`Precedence: "${f.evidence.precedence.winner.title}" wins`}
                  >
                    <Text>
                      {f.evidence.precedence.winner.rank > f.evidence.precedence.loser.rank
                        ? 'Higher authority (explicit decision) wins over older versions.'
                        : 'Newer source wins (equal authority).'}
                      {' '}Losing source: "{f.evidence.precedence.loser.title}" — the supersede-note repair banners it.
                    </Text>
                  </SectionMessage>
                )}
                {f.type === 'staleness' && f.evidence.timeline && (
                  <Stack space="space.50">
                    <Text weight="semibold">Timeline: page edited {String(f.evidence.timeline.last_modified || '').slice(0, 10)} → linked issues resolved after:</Text>
                    {(f.evidence.timeline.linked_issues_resolved_after || []).slice(0, 6).map((li, i) => (
                      <Text key={i} size="small">▪ {li.key} resolved {String(li.resolvedAt || '').slice(0, 10)}</Text>
                    ))}
                  </Stack>
                )}
                {(f.evidence.quotes || []).map((q, i) => (
                  <Stack key={i} space="space.50">
                    <Box xcss={xcss({ backgroundColor: 'color.background.neutral', padding: 'space.100', borderRadius: 'border.radius' })}>
                      <Text>“{q.quote}”</Text>
                      <Text size="small">
                        — {q.source_title}{q.section ? ` · ${q.section}` : ''}{q.ts ? ` · ${String(q.ts).slice(0, 10)}` : ''}
                      </Text>
                    </Box>
                    {q.source_url && <Link href={q.source_url}>Open source</Link>}
                  </Stack>
                ))}
                <Heading as="h4">Score breakdown</Heading>
                <Stack space="space.50">
                  {Object.values(f.evidence.features || {}).map((x, i) => (
                    <Text key={i} size="small">{x.name} = {String(x.value)}{x.contribution != null ? ` → ${x.contribution}` : ''} <Text size="small" as="span">({x.detail})</Text></Text>
                  ))}
                </Stack>
                {(data.repairs || []).length > 0 && (
                  <Stack space="space.50">
                    <Heading as="h4">Repairs</Heading>
                    {data.repairs.map((r) => (
                      <Inline key={r.id} space="space.100" alignBlock="center">
                        <Lozenge appearance={r.status === 'applied' ? 'success' : r.status === 'dismissed' ? 'default' : 'inprogress'} text={r.kind} />
                        <Text size="small">{r.kind} · {r.status}{r.appliedBy ? ` by ${r.appliedBy}` : ''}</Text>
                      </Inline>
                    ))}
                  </Stack>
                )}
              </Stack>
            )}
          </ModalBody>
          <ModalFooter>
            <Inline space="space.100">
              <Button appearance="primary" isLoading={busy} onClick={draft}>Draft repair</Button>
              <Button
                appearance="warning"
                isDisabled={busy || !(data && data.repairs && data.repairs.some((r) => r.status === 'drafted'))}
                onClick={approve}
              >
                Approve latest repair
              </Button>
              <Button isLoading={busy} onClick={() => act('setFindingStatus', { gtKey, status: 'resolved', actor: 'user' })}>Mark resolved</Button>
              <Button isLoading={busy} onClick={() => act('setFindingStatus', { gtKey, status: 'false_positive', actor: 'user' })}>False positive</Button>
              <Button appearance="subtle" onClick={onClose}>Close</Button>
            </Inline>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
};

const FindingsTable = ({ findings, onOpen }) => {
  const rows = (findings || []).map((f) => ({
    key: f.gtKey,
    cells: [
      { content: <Lozenge appearance={SEV_LOZENGES[f.severity] || 'default'} text={f.severity} /> },
      { content: <Text>{TYPE_LABELS[f.type] || f.type}</Text> },
      { content: <Text>{f.subjectRef} {f.subjectTitle || ''}</Text> },
      { content: <Text>{f.score != null ? Number(f.score).toFixed(2) : '—'}</Text> },
      { content: <Text>{f.status}</Text> },
      { content: <Button appearance="subtle" onClick={() => onOpen(f.gtKey)}>Evidence</Button> },
    ],
  }));
  const head = { cells: [
    { key: 'sev', content: 'Severity' },
    { key: 'type', content: 'Type' },
    { key: 'subject', content: 'Subject' },
    { key: 'score', content: 'Score' },
    { key: 'status', content: 'Status' },
    { key: 'act', content: '' },
  ] };
  return <DynamicTable head={head} rows={rows} rowsPerPage={10} emptyState={<Text>No findings — run an audit.</Text>} />;
};

const IssueContextCard = ({ issueKey, onChanged }) => {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (issueKey) invoke('getIssueContext', { issueKey }).then(setData).catch(() => {});
  }, [issueKey]);
  if (!issueKey) return null;
  return (
    <SectionMessage appearance={data && data.related.length > 0 ? 'warning' : 'info'} title={`Context of ${issueKey}`}>
      <Stack space="space.50">
        <Text>
          {data ? `${data.pagesReferencing} Confluence page(s) reference this issue · ${data.related.length} finding(s) mention it` : 'Checking context…'}
        </Text>
        {data && data.related.map((f) => (
          <Inline key={f.gtKey} space="space.100" alignBlock="center">
            <Lozenge appearance={SEV_LOZENGES[f.severity] || 'default'} text={f.severity} />
            <Text>{f.gtKey} · {TYPE_LABELS[f.type] || f.type} — {f.summary}</Text>
            <Button appearance="subtle" onClick={() => {}}>Evidence in findings tab</Button>
          </Inline>
        ))}
        {onChanged && null}
      </Stack>
    </SectionMessage>
  );
};

const Sparkline = ({ history }) => {
  if (!history || history.length < 2) return null;
  return (
    <Inline space="space.50" alignBlock="end">
      {history.map((h, i) => {
        const pct = Math.max(0, Math.min(100, h.total == null ? 0 : h.total));
        return <Box key={i} xcss={xcss({ width: '10px', height: `${Math.max(4, Math.round((pct / 100) * 44))}px`, backgroundColor: 'color.background.brand.bold', borderRadius: 'border.radius.small' })} />;
      })}
      <Text size="small">last {history.length} runs</Text>
    </Inline>
  );
};

const App = () => {
  const [ctx, setCtx] = useState(null);
  const [scope, setScope] = useState(null);
  const [dash, setDash] = useState(null);
  const [findings, setFindings] = useState(null);
  const [bench, setBench] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [pendingType, setPendingType] = useState('space');
  const [filterType, setFilterType] = useState(null);
  const [filterSev, setFilterSev] = useState(null);
  const [csv, setCsv] = useState(null);
  const issueKey = ctx && ctx.extension && ctx.extension.issue && ctx.extension.issue.key;

  useEffect(() => {
    (async () => {
      const c = await view.getContext();
      setCtx(c);
      const s = scopeFromContext(c);
      setScope(s);
    })();
  }, []);

  const loadAll = useCallback(async (s) => {
    if (!s || !s.scopeId) return;
    setBusy(true);
    setError(null);
    try {
      const [d, fnd] = await Promise.all([
        invoke('getDashboard', { scopeType: s.scopeType, scopeId: s.scopeId }),
        invoke('getFindings', { scopeType: s.scopeType, scopeId: s.scopeId, limit: 100 }),
      ]);
      setDash(d);
      setFindings(fnd.findings);
      try { setBench(await invoke('getBenchmark', {})); } catch (e) { setBench(null); }
      try { setCfg(await invoke('getConfig', {})); } catch (e) { setCfg(null); }
    } catch (e) {
      setError(e && e.message);
    }
    setBusy(false);
  }, []);

  useEffect(() => { if (scope) loadAll(scope); }, [scope, loadAll]);

  const runAudit = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke('runAuditNow', { scopeType: scope.scopeType, scopeId: scope.scopeId });
      await loadAll(scope);
    } catch (e) { setError(e && e.message); }
    setBusy(false);
  };

  if (!scope) {
    const scopes = cfg && cfg.scopes;
    return (
      <Stack space="space.200" spread="space.400">
        <Heading as="h3">Context Health</Heading>
        {scopes && scopes.length > 0 ? (
          <Inline space="space.100">
            <Text>Choose a configured scope:</Text>
            <Select
              id="scope-select"
              options={scopes.map((s) => ({ label: `${s.type}: ${s.id}`, value: `${s.type}|${s.id}` }))}
              onChange={(e) => {
                const [t, id] = String(e.value).split('|');
                setScope({ scopeType: t, scopeId: id });
              }}
            />
          </Inline>
        ) : (
          <SectionMessage appearance="info" title="No scope configured yet">
            <Text>Open a Jira project → Context Health, a Confluence space page with the macro, or configure scopes in the Config tab of a project page.</Text>
          </SectionMessage>
        )}
        {error && <SectionMessage appearance="error" title="Error"><Text>{error}</Text></SectionMessage>}
      </Stack>
    );
  }

  const score = dash && dash.score;

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center" spread="space-between">
        <Heading as="h3">Context Health · {scope.scopeType} {scope.scopeId}</Heading>
        <Inline space="space.100">
          <Button appearance="primary" isLoading={busy} onClick={runAudit}>Audit now</Button>
        </Inline>
      </Inline>
      <Chips meta={dash && dash.meta} />
      {error && <SectionMessage appearance="error" title="Error"><Text>{error}</Text></SectionMessage>}
      {busy && !dash && <Spinner size="large" />}

      <Tabs id="gt-tabs">
        <TabList>
          <Tab>Overview</Tab>
          <Tab>Findings</Tab>
          <Tab>Validation</Tab>
          <Tab>Config</Tab>
        </TabList>
        <TabPanel>
          {!score ? (
            <SectionMessage appearance="info" title="No audit yet">
              <Text>Run "Audit now" to score this scope. Nightly audits cover configured scopes automatically.</Text>
            </SectionMessage>
          ) : (
            <Stack space="space.200">
              <Inline space="space.200" alignBlock="center">
                <Heading as="h4">{score.total != null ? Math.round(score.total) : '—'}/100</Heading>
                {score.coverageFlag === 'low_data' && <Lozenge appearance="warning" text="low data — score indicative only" />}
                <Text size="small">last run {score.ts ? String(score.ts).slice(0, 16).replace('T', ' ') : '—'}</Text>
              </Inline>
              <Sparkline history={dash.history} />
              {issueKey && <IssueContextCard issueKey={issueKey} />}
              <ScoreBars subscores={score.subscores} weights={score.weights} />
              {dash && dash.counts && (
                <Inline space="space.200">
                  <Text weight="semibold">S1 {dash.counts.bySeverity.S1}</Text>
                  <Text weight="semibold">S2 {dash.counts.bySeverity.S2}</Text>
                  <Text weight="semibold">S3 {dash.counts.bySeverity.S3}</Text>
                  <Text weight="semibold">S4 {dash.counts.bySeverity.S4}</Text>
                </Inline>
              )}
              {dash && dash.topFindings && dash.topFindings.length > 0 && (
                <Stack space="space.100">
                  <Heading as="h4">Top findings</Heading>
                  {dash.topFindings.map((f) => (
                    <Inline key={f.gtKey} space="space.100" alignBlock="center">
                      <Lozenge appearance={SEV_LOZENGES[f.severity] || 'default'} text={f.severity} />
                      <Text>{f.gtKey} · {TYPE_LABELS[f.type] || f.type} — {f.summary}</Text>
                      <Button appearance="subtle" onClick={() => setDrawer(f.gtKey)}>Evidence</Button>
                    </Inline>
                  ))}
                </Stack>
              )}
            </Stack>
          )}
        </TabPanel>
        <TabPanel>
          {findings ? (
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center">
                <Select
                  id="filter-type"
                  spacing="compact"
                  options={[
                    { label: 'All types', value: '' },
                    { label: 'Staleness', value: 'staleness' },
                    { label: 'Contradiction', value: 'contradiction' },
                    { label: 'Orphan', value: 'orphan' },
                    { label: 'Duplicate', value: 'duplicate' },
                    { label: 'Owner gap', value: 'owner' },
                  ]}
                  onChange={(e) => setFilterType(e.value || null)}
                />
                <Select
                  id="filter-sev"
                  spacing="compact"
                  options={[
                    { label: 'All severities', value: '' },
                    { label: 'S1', value: 'S1' },
                    { label: 'S2', value: 'S2' },
                    { label: 'S3', value: 'S3' },
                    { label: 'S4', value: 'S4' },
                  ]}
                  onChange={(e) => setFilterSev(e.value || null)}
                />
                <Button
                  appearance="subtle"
                  onClick={async () => {
                    const res = await invoke('exportCsv', { scopeType: scope.scopeType, scopeId: scope.scopeId });
                    setCsv(res.csv);
                  }}
                >
                  Export CSV
                </Button>
              </Inline>
              <FindingsTable
                findings={findings.filter((f) => (!filterType || f.type === filterType) && (!filterSev || f.severity === filterSev))}
                onOpen={setDrawer}
              />
            </Stack>
          ) : <Spinner size="large" />}
        </TabPanel>
        <TabPanel>
          {bench && bench.cases && bench.cases.length > 0 ? (
            <Stack space="space.100">
              <Inline space="space.200">
                <Text weight="semibold">Pre-registered seed cases detected: {bench.summary.detected}/{bench.summary.registered}</Text>
                {bench.summary.recall != null && <Lozenge appearance="default" text={`recall ${bench.summary.recall}`} />}
              </Inline>
              <FindingsTable findings={[]} onOpen={setDrawer} />
              {bench.cases.map((c) => (
                <Inline key={c.seedKey} space="space.100" alignBlock="center">
                  <Lozenge appearance={c.detected ? 'success' : 'removed'} text={c.detected ? 'detected' : 'missed'} />
                  <Text>{c.seedKey} · expected {c.expectedType}{c.expectedSeverity ? `/${c.expectedSeverity}` : ''}{c.gtKey ? ` → ${c.gtKey}` : ''}</Text>
                </Inline>
              ))}
            </Stack>
          ) : (
            <SectionMessage appearance="info" title="No benchmark cases registered">
              <Text>Seed the demo site (seed/seed_demo_site.js) to register the 40 pre-registered defect cases, then re-run the audit.</Text>
            </SectionMessage>
          )}
        </TabPanel>
        <TabPanel>
          {cfg ? (
            <Stack space="space.150">
              <Heading as="h4">Configured scopes</Heading>
              {cfg.scopes.length === 0 && <Text>None yet. Add scopes here (type space/project + id).</Text>}
              {cfg.scopes.map((s, i) => (
                <Inline key={i} space="space.100"><Lozenge appearance="default" text={`${s.type}: ${s.id}`} /></Inline>
              ))}
              <Inline space="space.100">
                <Select
                  id="scope-type-select"
                  options={[{ label: 'space', value: 'space' }, { label: 'project', value: 'project' }]}
                  onChange={(e) => setPendingType(e.value)}
                />
                <Button
                  onClick={async () => {
                    const id = (scope && scope.scopeId) || (ctx && ctx.extension && ctx.extension.project && ctx.extension.project.key);
                    const t = pendingType || scope.scopeType;
                    const scopes = [...(cfg.scopes || []), { type: t, id }];
                    const res = await invoke('setConfig', { scopes });
                    setCfg({ ...cfg, ...res });
                  }}
                >
                  Add current scope
                </Button>
              </Inline>
              <Heading as="h4">Detectors</Heading>
              {Object.entries(cfg.detectors || {}).map(([k, v]) => (
                <Inline key={k} space="space.100" alignBlock="center">
                  <Toggle id={`tg-${k}`} isChecked={v}
                    onChange={async (e) => {
                      const detectors = { ...cfg.detectors, [k]: e.isChecked };
                      const res = await invoke('setConfig', { detectors });
                      setCfg({ ...cfg, ...res });
                    }} />
                  <Text>{TYPE_LABELS[k] || k}</Text>
                </Inline>
              ))}
            </Stack>
          ) : <Spinner size="large" />}
        </TabPanel>
      </Tabs>

      <EvidenceDrawer gtKey={drawer} onClose={() => setDrawer(null)} onChanged={() => loadAll(scope)} />
      <ModalTransition>
        {csv && (
          <Modal onClose={() => setCsv(null)} width="large">
            <ModalHeader title="Findings export (CSV)" />
            <ModalBody>
              <Box xcss={xcss({ backgroundColor: 'color.background.neutral', padding: 'space.100', borderRadius: 'border.radius', overflowX: 'auto' })}>
                <Text size="small">{csv.slice(0, 4000)}</Text>
              </Box>
            </ModalBody>
            <ModalFooter>
              <Button appearance="primary" onClick={() => setCsv(null)}>Done</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
