// Ripple Trace global page (UI Kit): Apps > Ripple Trace in Jira.
//
// One space picker at the top, then four tabs:
//   - Change Requests: approval and task progress across the space
//   - Traceability gaps: coverage figures and every missing link an auditor
//     would find (untested requirements, unverified risk controls, ...)
//   - What-if: pick any requirement, risk control or change request and see
//     its ripple before anything is changed
//   - Demo setup: create the Aurora Pump demo data in the chosen space
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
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
import { ImpactSummary, ImpactTable, OwnersAndTeams, PlanProgress, ItemLink, NotAnalysable } from './impact.jsx';
import { provenance } from '../engine/display.js';
import { RULESET_PROVENANCE } from '../engine/model.js';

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

// ------------------------------------------------------ change requests

/** Show the exact count beside UI Kit's charts so readers can get the
 * figures without hovering over individual bars.
 */
function Metric({ label, value, background = 'color.background.neutral' }) {
  return (
    <Box padding="space.200" backgroundColor={background}>
      <Stack space="space.050">
        <Text>{label}</Text>
        <Heading as="h4" size="xlarge">{String(value)}</Heading>
      </Stack>
    </Box>
  );
}

const CHANGE_HEAD = {
  cells: [
    { key: 'change', content: 'Change Request' },
    { key: 'status', content: 'Jira status' },
    { key: 'approval', content: 'Plan' },
    { key: 'tasks', content: 'Tasks done' },
    { key: 'record', content: 'Confluence record' },
  ],
};

/** DynamicTable expects cells in header order. Keep workflow status,
 * approval and task progress separate because each can change on its own.
 */
function changeRow(row) {
  return {
    key: row.key,
    cells: [
      { key: 'change', content: (
        <Stack space="space.050">
          <Link href={row.url} openNewTab>{`${row.key} · ${row.title}`}</Link>
          <Text>{row.assignee}</Text>
        </Stack>
      ) },
      { key: 'status', content: row.status },
      { key: 'approval', content: (
        <Stack space="space.050" alignInline="start">
          <Lozenge appearance={row.approved ? 'success' : 'moved'}>{row.approved ? 'Approved' : 'Awaiting plan'}</Lozenge>
          {row.approvedOn && <Text>{row.approvedOn}</Text>}
          {row.approved && <Text>{`Independent reviewer · ${row.independent}`}</Text>}
        </Stack>
      ) },
      { key: 'tasks', content: row.total ? (
        <Stack space="space.050">
          <Text>{`${row.done} of ${row.total}`}</Text>
          <ProgressBar value={row.ratio} appearance={row.ratio === 1 ? 'success' : 'default'} ariaLabel={`${row.key} tasks done`} />
          {row.unavailable > 0 && <Text>{`${row.unavailable} unavailable`}</Text>}
        </Stack>
      ) : row.approved ? 'No tasks' : '—' },
      { key: 'record', content: row.recordUrl
        ? <Link href={row.recordUrl} openNewTab>View record</Link>
        : row.recordError ? 'Write failed' : row.approved ? 'Pending' : '—' },
    ],
  };
}

/** Refresh the figures, chart and table together. They share one resolver
 * response, including its limit on how many requests were checked.
 */
function ChangesView({ projectKey }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await call('changeRequests', { projectKey }));
    } catch (e) {
      setError(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (loading && !result) return <Spinner label="Reading change requests" />;
  return (
    <Stack space="space.200">
      <Inline alignBlock="center" spread="space-between" shouldWrap>
        <Heading as="h3">{`Change Requests in ${projectKey}`}</Heading>
        <Button onClick={refresh} isDisabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</Button>
      </Inline>
      {error && <Problem title="Could not read change requests" error={error} />}
      {!error && result?.total === 0 && (
        <SectionMessage title="No Change Requests yet" appearance="information">
          <Text>Open Demo setup to create the Aurora Pump example, or add a Change Request in this space.</Text>
        </SectionMessage>
      )}
      {!error && result?.total > 0 && (
        <Stack space="space.200">
          {result.truncated && <Text>{`Showing the first ${result.total} requests by key. All figures refer to this selection.`}</Text>}
          <Inline space="space.150" shouldWrap>
            <Metric label="Change Requests" value={result.total} />
            <Metric label="Approved plans" value={result.approved} background="color.background.success" />
            <Metric label="Awaiting plan" value={result.awaiting} background="color.background.warning" />
            <Metric label="Tasks outstanding" value={result.outstanding} background="color.background.information" />
          </Inline>
          <BarChart
            title="Change Requests by plan progress"
            data={result.chart}
            xAccessor="stage"
            yAccessor="requests"
            height={240}
            hideMenu
          />
          <Text>Open a request’s Ripple Trace panel to check for drift and preview the closure gate. Unavailable tasks count as outstanding.</Text>
          <DynamicTable head={CHANGE_HEAD} rows={result.rows.map(changeRow)} rowsPerPage={10} label="Change Requests and plan progress" />
        </Stack>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- gaps

const GAP_STYLE = { 3: 'removed', 2: 'moved', 1: 'default' };
const GAP_HEAD = {
  cells: [
    { key: 'gap', content: 'Gap', width: 42, shouldTruncate: false },
    { key: 'item', content: 'Item', width: 40 },
    { key: 'type', content: 'Type', width: 18 },
  ],
};

/** "12 of 13 leaf requirements have a verifying test" with a bar. */
function Coverage({ label, value }) {
  const ratio = value.total ? value.covered / value.total : 0;
  // Use UI Kit's neutral fill for every partial bar and green for full
  // coverage. The third appearance, inverse, is for contrasting surfaces.
  const appearance = ratio === 1 ? 'success' : 'default';
  return (
    <Stack space="space.050">
      <Text>{`${label}: ${value.covered} of ${value.total}`}</Text>
      {value.total > 0 && <ProgressBar value={ratio} appearance={appearance} ariaLabel={label} />}
    </Stack>
  );
}

/** Show missing links separately from tests waiting for fresh evidence.
 * Completing a re-verification task can remove a suspect test on the next
 * scan without changing any link or the coverage figures.
 */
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

  // Lozenges shorten long text. Keep the gap wording in a wrapping Text
  // cell and use the short work type label for the severity colour.
  const rows = result.gaps.map((g) => ({
    key: `${g.key}-${g.gap}`,
    cells: [
      { key: 'gap', content: <Text>{g.label}</Text> },
      { key: 'item', content: <ItemLink item={g} /> },
      { key: 'type', content: <Lozenge appearance={GAP_STYLE[g.severity]}>{g.typeLabel}</Lozenge> },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.150" shouldWrap>
        <Metric label="Work items scanned" value={result.scanned} />
        <Metric label="Traceability gaps" value={result.gaps.length} background={rows.length ? 'color.background.warning' : 'color.background.success'} />
        <Metric label="Suspect tests" value={result.suspectTests.length} background="color.background.information" />
      </Inline>
      <Heading as="h3">Link coverage</Heading>
      <Inline space="space.400" shouldWrap>
        <Coverage label="Leaf requirements with a verifying test" value={result.coverage.requirements} />
        <Coverage label="Risk controls verified for effectiveness" value={result.coverage.riskControls} />
        <Coverage label="Hazards with a risk control" value={result.coverage.hazards} />
      </Inline>
      {rows.length > 0 ? <DynamicTable isFixedSize head={GAP_HEAD} rows={rows} rowsPerPage={10} /> : <Text>No traceability gaps found.</Text>}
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

/** The picker can analyse another item without opening its Jira panel.
 * Share the panel's read-only components and leave approval on the issue
 * so the resolver can verify the issue key supplied by Jira.
 */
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
          <Text size="small">{RULESET_PROVENANCE}</Text>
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

/** Run the four setup steps in order, each in its own Forge invocation.
 * This gives each step a separate time budget. Keep the failed step visible
 * so an administrator knows which permission or project setting to check.
 */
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
        Creates the fictional Aurora Pump demo with linked requirements, hazards, risk controls, tests and design documents.
        Setup assigns new Jira work items to you when Jira allows it. Otherwise it keeps Jira’s default assignment.
        Running setup again fills in missing items and refreshes remote links without reassigning existing work.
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

/** Keep the space picker above the tabs. A new project or setup run changes
 * each tab's React key so local results cannot carry over to the next scan.
 */
function App() {
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState(null);
  const [loadError, setLoadError] = useState(null);
  // Bump the view keys when setup finishes so every data tab re-reads Jira.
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
        <Stack space="space.200">
          <Stack>
            <Label labelFor="space">Jira space</Label>
            <Select id="space" options={projects} value={project} onChange={(o) => o && setProject(o)} />
          </Stack>
          <Tabs id="ripple-trace-home-tabs">
            <TabList>
              <Tab>Change Requests</Tab>
              <Tab>Traceability gaps</Tab>
              <Tab>What-if</Tab>
              <Tab>Demo setup</Tab>
            </TabList>
            <TabPanel>
              <Box paddingBlock="space.200">{project && <ChangesView key={`${project.value}-changes-${dataVersion}`} projectKey={project.value} />}</Box>
            </TabPanel>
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
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
