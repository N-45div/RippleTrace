// Ripple Trace issue panel (UI Kit).
//
// Shows what changing this work item ripples to: which risk controls and
// hazards need safety re-assessment, which tests must be re-run, which code
// and documents need review, and why (the link path behind each item).
//
// UI Kit renders natively inside Jira, so only components exported by
// @forge/react may be used (no <div>, <span>, etc.). Data comes from backend
// resolver functions, called with `invoke` from @forge/bridge.
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Tooltip,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

// Lozenge colour per action, strongest first (see engine/model.js ACTIONS).
const ACTION_STYLE = {
  CHANGED: 'new',
  SAFETY: 'removed',
  REVERIFY: 'moved',
  CODE_REVIEW: 'inprogress',
  REVIEW: 'default',
};
const ACTION_ORDER = ['SAFETY', 'REVERIFY', 'CODE_REVIEW', 'REVIEW'];

const IMPACT_HEAD = {
  cells: [
    { key: 'action', content: 'Action' },
    { key: 'item', content: 'Item' },
    { key: 'type', content: 'Type' },
    { key: 'why', content: 'Why' },
  ],
};

/** One row of the impact table. */
function impactRow(item) {
  const label = item.conditional ? `${item.actionLabel} (if ${item.via} changes)` : item.actionLabel;
  return {
    key: item.key,
    cells: [
      {
        key: 'action',
        content: (
          <Tooltip content={item.reference}>
            <Lozenge appearance={item.conditional ? 'default' : ACTION_STYLE[item.action]} isBold={!item.conditional}>
              {label}
            </Lozenge>
          </Tooltip>
        ),
      },
      {
        key: 'item',
        content: item.url ? (
          <Link href={item.url} openNewTab>
            {item.title || item.key}
          </Link>
        ) : (
          item.title || item.key
        ),
      },
      { key: 'type', content: item.typeLabel },
      { key: 'why', content: item.why },
    ],
  };
}

/** Counts per action, e.g. "2 Safety re-assessment", as lozenges. */
function ActionCounts({ summary, items }) {
  const labelOf = Object.fromEntries(items.map((i) => [i.action, i.actionLabel]));
  return (
    <Inline space="space.100" shouldWrap>
      {ACTION_ORDER.filter((a) => summary.byAction[a].definite + summary.byAction[a].conditional > 0).map((a) => {
        const { definite, conditional } = summary.byAction[a];
        return (
          <Lozenge key={a} appearance={ACTION_STYLE[a]}>
            {`${definite}${conditional ? ` + ${conditional} if` : ''} ${labelOf[a] ?? a}`}
          </Lozenge>
        );
      })}
    </Inline>
  );
}

function ImpactView() {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { siteUrl } = await view.getContext();
      const answer = await invoke('analyzeIssue', { siteUrl });
      if (answer.ok) setResult(answer);
      else setError(answer.error);
    } catch (e) {
      setError(String(e?.message ?? e));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    run();
  }, [run]);

  if (loading && !result) return <Spinner label="Tracing the ripple" />;
  if (error) {
    return (
      <SectionMessage appearance="error" title="Could not analyse this work item">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!result.supported) {
    return (
      <SectionMessage appearance="information" title="Nothing to trace from here">
        <Text>
          Ripple Trace analyses changes to Change Requests, Requirements and Risk Controls.
          {result.root.typeLabel ? ` This is a ${result.root.typeLabel}.` : ' This work item type is not part of the traceability model.'}
        </Text>
      </SectionMessage>
    );
  }

  const { summary, impacted, changed } = result;
  const changedKeys = changed.map((c) => c.key).join(', ');
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading as="h3">
          {summary.total === 0 ? 'No ripple found' : `Ripples to ${summary.total} item${summary.total === 1 ? '' : 's'}`}
        </Heading>
        <Text>
          Changing <Strong>{changedKeys || result.root.key}</Strong>: {summary.definite} definitely affected
          {summary.conditional ? `, ${summary.conditional} more if a reviewed item turns out to change` : ''}.
        </Text>
        <ActionCounts summary={summary} items={impacted} />
      </Stack>

      {summary.safetyRelevant && (
        <SectionMessage appearance="warning" title="Safety-relevant change">
          <Text>
            Risk controls or hazards are affected. Re-assess risk before release (supports evidence for IEC 62304
            §7.4).
          </Text>
        </SectionMessage>
      )}

      {impacted.length > 0 && <DynamicTable head={IMPACT_HEAD} rows={impacted.map(impactRow)} />}

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="subtle" onClick={run} isDisabled={loading}>
          {loading ? 'Re-running…' : 'Re-run'}
        </Button>
        <Text>
          {`Fingerprint ${result.fingerprint.slice(0, 12)} · ${result.ruleset} · ${result.stats.workItemsRead} work items read in ${result.stats.ms} ms`}
        </Text>
      </Inline>
    </Stack>
  );
}

// ---------------------------------------------------------------- diagnostics

const PROBE_HEAD = {
  cells: [
    { key: 'query', content: 'Teamwork Graph query' },
    { key: 'status', content: 'Status' },
    { key: 'count', content: 'Results' },
    { key: 'detail', content: 'Detail' },
  ],
};

/** Checks which Teamwork Graph queries work for this user on this site. */
function DiagnosticsView() {
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      setReport(await invoke('twgProbe'));
    } catch (e) {
      setError(String(e?.message ?? e));
    }
    setRunning(false);
  };

  const rows = (report?.results ?? []).map((r) => ({
    key: r.name,
    cells: [
      { key: 'query', content: r.name },
      { key: 'status', content: <Lozenge appearance={r.ok ? 'success' : 'removed'}>{r.ok ? 'ok' : 'failed'}</Lozenge> },
      { key: 'count', content: String(r.count) },
      { key: 'detail', content: r.error ?? '' },
    ],
  }));

  return (
    <Stack space="space.100">
      <Button onClick={run} isDisabled={running}>
        {running ? 'Checking…' : 'Check Teamwork Graph'}
      </Button>
      {error && (
        <SectionMessage appearance="error" title="Check failed">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {report && <DynamicTable head={PROBE_HEAD} rows={rows} />}
    </Stack>
  );
}

function App() {
  return (
    <Tabs id="ripple-trace-tabs">
      <TabList>
        <Tab>Impact</Tab>
        <Tab>Diagnostics</Tab>
      </TabList>
      <TabPanel>
        <Box paddingBlock="space.100">
          <ImpactView />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.100">
          <DiagnosticsView />
        </Box>
      </TabPanel>
    </Tabs>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
