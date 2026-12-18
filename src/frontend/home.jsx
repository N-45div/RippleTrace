// Ripple Trace global page (UI Kit): Apps > Ripple Trace in Jira.
//
// One space picker at the top, then three tabs:
//   - Traceability gaps: coverage figures and every missing link an auditor
//     would find (untested requirements, unverified risk controls, ...)
//   - What-if: pick any requirement, risk control or change request and see
//     its ripple before anything is changed
//   - Demo setup: create the Aurora Pump demo data in the chosen space
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import { ImpactSummary, ImpactTable, OwnersAndTeams, PlanProgress, ItemLink, NotAnalysable, provenance } from './impact.jsx';

/** Call a resolver that answers { ok, ... } and throw its error otherwise. */
async function call(name, payload = {}) {
  const { siteUrl } = await view.getContext();
  const answer = await invoke(name, { ...payload, siteUrl });
  if (answer && answer.ok === false) throw new Error(answer.error);
  return answer;
}

/** Error box shared by the tabs. */
const Problem = ({ title, error }) => (
  <SectionMessage appearance="error" title={title}>
    <Text>{error}</Text>
  </SectionMessage>
);

// ---------------------------------------------------------------- gaps

const GAP_STYLE = { 3: 'removed', 2: 'moved', 1: 'default' };
const GAP_HEAD = {
  cells: [
    { key: 'gap', content: 'Gap' },
    { key: 'item', content: 'Item' },
    { key: 'type', content: 'Type' },
  ],
};

/** "12 of 13 leaf requirements have a verifying test" with a bar. */
function Coverage({ label, value }) {
  const ratio = value.total ? value.covered / value.total : 1;
  return (
    <Stack space="space.050">
      <Text>{`${label}: ${value.covered} of ${value.total}`}</Text>
      <ProgressBar value={ratio} appearance={ratio === 1 ? 'success' : 'default'} ariaLabel={label} />
    </Stack>
  );
}

function GapsView({ projectKey }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const scan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await call('projectGaps', { projectKey }));
    } catch (e) {
      setError(String(e?.message ?? e));
    }
    setLoading(false);
  }, [projectKey]);

  // Scan whenever the chosen space changes.
  useEffect(() => {
    setResult(null);
    scan();
  }, [scan]);

  if (error) return <Problem title="Could not scan for gaps" error={error} />;
  if (!result) return <Spinner label="Scanning for gaps" />;
  if (result.scanned === 0) {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="information" title="No Ripple Trace items in this space">
          <Text>Use the Demo setup tab to create the Aurora Pump demo, or add Requirements, Risk Controls, Hazards and Test Cases.</Text>
        </SectionMessage>
        <Inline>
          <Button appearance="subtle" onClick={scan} isDisabled={loading}>
            {loading ? 'Scanning…' : 'Scan again'}
          </Button>
        </Inline>
      </Stack>
    );
  }

  const rows = result.gaps.map((g) => ({
    key: `${g.key}-${g.gap}`,
    cells: [
      { key: 'gap', content: <Lozenge appearance={GAP_STYLE[g.severity]}>{g.label}</Lozenge> },
      { key: 'item', content: <ItemLink item={g} /> },
      { key: 'type', content: g.typeLabel },
    ],
  }));

  return (
    <Stack space="space.200">
      <Heading as="h3">
        {result.gaps.length === 0 ? 'No traceability gaps' : `${result.gaps.length} traceability gap${result.gaps.length === 1 ? '' : 's'}`}
      </Heading>
      <Inline space="space.400" shouldWrap>
        <Coverage label="Leaf requirements with a verifying test" value={result.coverage.requirements} />
        <Coverage label="Risk controls verified for effectiveness" value={result.coverage.riskControls} />
        <Coverage label="Hazards with a risk control" value={result.coverage.hazards} />
      </Inline>
      {rows.length > 0 && <DynamicTable head={GAP_HEAD} rows={rows} />}
      <Heading as="h3">{`Suspect tests · ${result.suspectTests.length}`}</Heading>
      <Text>Coverage counts links. A test needs fresh evidence until all its visible plan tasks are done.</Text>
      {result.suspectTests.map((item) => (
        <Inline key={item.key} space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance="moved">{item.labelOnly ? 'Label only · status unknown' : `${item.outstanding} outstanding`}</Lozenge>
          <ItemLink item={item} />
        </Inline>
      ))}
      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={scan} isDisabled={loading}>
          {loading ? 'Scanning…' : 'Scan again'}
        </Button>
        <Text>{`${result.scanned} items scanned in ${result.projectKey}`}</Text>
      </Inline>
    </Stack>
  );
}

// ---------------------------------------------------------------- what-if

function WhatIfView({ projectKey }) {
  const [items, setItems] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Load the pickable items for the chosen space.
  useEffect(() => {
    setItems(null);
    setChosen(null);
    setResult(null);
    call('listAnalysable', { projectKey })
      .then((answer) => setItems(answer.items.map((i) => ({ label: `${i.key} · ${i.summary} (${i.type})`, value: i.key }))))
      .catch((e) => setError(String(e?.message ?? e)));
  }, [projectKey]);

  const analyse = async (option) => {
    setChosen(option);
    setResult(null);
    setError(null);
    if (!option) return;
    setLoading(true);
    try {
      setResult(await call('analyzeKey', { issueKey: option.value }));
    } catch (e) {
      setError(String(e?.message ?? e));
    }
    setLoading(false);
  };

  if (!items && !error) return <Spinner label="Loading items" />;

  return (
    <Stack space="space.200">
      <Text>Pick a requirement, risk control or change request to see what changing it would affect. Nothing is changed.</Text>
      <Stack>
        <Label labelFor="whatif-item">Item to change</Label>
        <Select id="whatif-item" options={items ?? []} value={chosen} onChange={analyse} isClearable placeholder="Choose an item" />
      </Stack>
      {error && <Problem title="Could not analyse" error={error} />}
      {loading && <Spinner label="Tracing the ripple" />}
      {result && !result.supported && <NotAnalysable root={result.root} />}
      {result && result.supported && (
        <Stack space="space.200">
          <ImpactSummary result={result} />
          <PlanProgress result={result} />
          <ImpactTable result={result} />
          <OwnersAndTeams result={result} showNotice={false} />
          <Text>{provenance(result)}</Text>
        </Stack>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- setup

// Must match STEPS in src/setup/steps.js.
const STEPS = [
  { id: 'schema', label: 'Work types and link types' },
  { id: 'items', label: 'Demo work items' },
  { id: 'links', label: 'Traceability links' },
  { id: 'docs', label: 'Design pages and pull request links' },
];

const STATUS_LOZENGE = {
  waiting: { appearance: 'default', text: 'waiting' },
  running: { appearance: 'inprogress', text: 'running' },
  done: { appearance: 'success', text: 'done' },
  failed: { appearance: 'removed', text: 'failed' },
};

const STEP_HEAD = {
  cells: [
    { key: 'step', content: 'Step' },
    { key: 'status', content: 'Status' },
    { key: 'result', content: 'Result' },
  ],
};

function SetupView({ projectKey, onFinished }) {
  // Per-step state: { status, result }.
  const [progress, setProgress] = useState({});
  const [running, setRunning] = useState(false);
  // 'ok' once every step finished, so we can say what to look at next.
  const [outcome, setOutcome] = useState(null);
  // Jira key of the demo change request (CR-1), reported by the links step.
  const [changeRequestKey, setChangeRequestKey] = useState(null);

  const update = (id, patch) => setProgress((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  // Run the steps in order and stop at the first failure.
  const runSetup = async () => {
    setRunning(true);
    setOutcome(null);
    setProgress(Object.fromEntries(STEPS.map((s) => [s.id, { status: 'waiting', result: '' }])));
    let failed = false;
    for (const step of STEPS) {
      update(step.id, { status: 'running' });
      try {
        const answer = await call('setupStep', { step: step.id, projectKey });
        update(step.id, { status: 'done', result: answer.summary });
        if (answer.changeRequestKey) setChangeRequestKey(answer.changeRequestKey);
      } catch (e) {
        update(step.id, { status: 'failed', result: String(e?.message ?? e) });
        failed = true;
        break;
      }
    }
    setRunning(false);
    setOutcome(failed ? 'failed' : 'ok');
    // Let the other tabs re-read the space: it has new items now.
    onFinished?.();
  };

  const rows = STEPS.map((step) => {
    const state = progress[step.id];
    const lozenge = state ? STATUS_LOZENGE[state.status] : null;
    return {
      key: step.id,
      cells: [
        { key: 'step', content: step.label },
        { key: 'status', content: lozenge ? <Lozenge appearance={lozenge.appearance}>{lozenge.text}</Lozenge> : '' },
        { key: 'result', content: state?.result ?? '' },
      ],
    };
  });

  return (
    <Stack space="space.200">
      <Text>
        Creates the Aurora Pump demo in this space: a fictional insulin pump with requirements, hazards, risk controls,
        tests and design documents, all linked. Safe to run again; it only adds what is missing.
      </Text>
      <SectionMessage appearance="information" title="Before you start">
        <Text>
          You need to be a Jira administrator, and the space must be company-managed. Setup adds five work types and
          five link types to your site, and creates a Confluence space for design pages.
        </Text>
      </SectionMessage>
      <Inline>
        <Button appearance="primary" onClick={runSetup} isDisabled={running}>
          {running ? 'Setting up…' : `Set up demo data in ${projectKey}`}
        </Button>
      </Inline>
      <DynamicTable head={STEP_HEAD} rows={rows} />
      {outcome === 'ok' && (
        <SectionMessage appearance="success" title="Demo data is ready">
          <Text>
            {`Open the Traceability gaps tab to see the deliberate gaps, or open the demo change request ${
              changeRequestKey ? `${changeRequestKey} (CR-1)` : 'CR-1'
            } and its Ripple Trace panel to see the ripple.`}
          </Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- page

function App() {
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState(null);
  const [loadError, setLoadError] = useState(null);
  // Bumped when the demo setup finishes. It is part of the gaps and what-if
  // views' keys, so React remounts them and they scan the new data.
  const [dataVersion, setDataVersion] = useState(0);

  // Load the space picker once. Default to AUR (the demo space) if present.
  useEffect(() => {
    invoke('setupProjects')
      .then((list) => {
        const options = list.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
        setProjects(options);
        setProject(options.find((o) => o.value === 'AUR') ?? options[0] ?? null);
      })
      .catch((e) => setLoadError(String(e?.message ?? e)));
  }, []);

  if (loadError) return <Problem title="Could not load spaces" error={loadError} />;
  if (!projects) return <Spinner label="Loading" />;

  return (
    <Stack space="space.200">
      {/* No page heading: Jira already shows the app title above the page. */}
      {projects.length === 0 ? (
        <SectionMessage appearance="warning" title="No company-managed spaces">
          <Text>Create a company-managed Jira space first, then reload this page.</Text>
        </SectionMessage>
      ) : (
        <>
          <Stack>
            <Label labelFor="space">Jira space</Label>
            <Select id="space" options={projects} value={project} onChange={(o) => o && setProject(o)} />
          </Stack>
          <Tabs id="ripple-trace-home-tabs">
            <TabList>
              <Tab>Traceability gaps</Tab>
              <Tab>What-if</Tab>
              <Tab>Demo setup</Tab>
            </TabList>
            <TabPanel>
              <Box paddingBlock="space.200">{project && <GapsView key={`${project.value}-${dataVersion}`} projectKey={project.value} />}</Box>
            </TabPanel>
            <TabPanel>
              <Box paddingBlock="space.200">{project && <WhatIfView key={`${project.value}-${dataVersion}`} projectKey={project.value} />}</Box>
            </TabPanel>
            <TabPanel>
              <Box paddingBlock="space.200">{project && <SetupView projectKey={project.value} onFinished={() => setDataVersion((v) => v + 1)} />}</Box>
            </TabPanel>
          </Tabs>
        </>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
