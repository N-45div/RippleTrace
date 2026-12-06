// Ripple Trace global page (UI Kit): Apps > Ripple Trace in Jira.
//
// For now it hosts the demo setup: pick a company-managed space and create
// the Aurora Pump demo (work types, link types, 36 work items, 38 links,
// Confluence design pages). Setup runs as a sequence of short backend steps so
// that none of them hits the time limit, and the page shows each one's result.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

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

const HEAD = {
  cells: [
    { key: 'step', content: 'Step' },
    { key: 'status', content: 'Status' },
    { key: 'result', content: 'Result' },
  ],
};

function App() {
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState(null);
  const [loadError, setLoadError] = useState(null);
  // Per-step state: { status, result }.
  const [progress, setProgress] = useState({});
  const [running, setRunning] = useState(false);

  // Load the project picker once. Default to AUR (the demo space) if present.
  useEffect(() => {
    invoke('setupProjects')
      .then((list) => {
        const options = list.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
        setProjects(options);
        setProject(options.find((o) => o.value === 'AUR') ?? options[0] ?? null);
      })
      .catch((e) => setLoadError(String(e?.message ?? e)));
  }, []);

  const update = (id, patch) => setProgress((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  // Run the steps in order and stop at the first failure.
  const runSetup = async () => {
    setRunning(true);
    setProgress(Object.fromEntries(STEPS.map((s) => [s.id, { status: 'waiting', result: '' }])));
    const { siteUrl } = await view.getContext();
    for (const step of STEPS) {
      update(step.id, { status: 'running' });
      let answer;
      try {
        answer = await invoke('setupStep', { step: step.id, projectKey: project.value, siteUrl });
      } catch (e) {
        answer = { ok: false, error: String(e?.message ?? e) };
      }
      if (!answer.ok) {
        update(step.id, { status: 'failed', result: answer.error });
        break;
      }
      update(step.id, { status: 'done', result: answer.summary });
    }
    setRunning(false);
  };

  if (loadError) {
    return (
      <SectionMessage appearance="error" title="Could not load projects">
        <Text>{loadError}</Text>
      </SectionMessage>
    );
  }
  if (!projects) return <Spinner label="Loading" />;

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
      <Heading as="h1">Ripple Trace</Heading>
      <Text>
        Set up the Aurora Pump demo: a fictional insulin pump with requirements, hazards, risk controls, tests and
        design documents, all linked. Safe to run again; it only adds what is missing.
      </Text>
      <SectionMessage appearance="information" title="Before you start">
        <Text>
          You need to be a Jira administrator, and the space must be company-managed. Setup adds five work types and
          five link types to your site, and creates a Confluence space for design pages.
        </Text>
      </SectionMessage>
      {projects.length === 0 ? (
        <SectionMessage appearance="warning" title="No company-managed spaces">
          <Text>Create a company-managed Jira space first, then reload this page.</Text>
        </SectionMessage>
      ) : (
        <Inline space="space.100" alignBlock="end">
          <Stack>
            <Label labelFor="project">Jira space</Label>
            <Select id="project" options={projects} value={project} onChange={setProject} isDisabled={running} />
          </Stack>
          <Button appearance="primary" onClick={runSetup} isDisabled={running || !project}>
            {running ? 'Setting up…' : 'Set up demo data'}
          </Button>
        </Inline>
      )}
      <DynamicTable head={HEAD} rows={rows} />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
