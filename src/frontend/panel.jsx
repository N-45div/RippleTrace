// Ripple Trace issue panel (UI Kit).
//
// UI Kit renders natively inside Jira, so we may only use components that
// @forge/react exports (no <div>, <span>, etc.). Data comes from backend
// resolver functions, called with `invoke` from @forge/bridge.
//
// For now the panel shows the Teamwork Graph probe: one row per query, so we
// can see on a real site which graph hops our app is allowed to read.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Table columns for the probe results.
const HEAD = {
  cells: [
    { key: 'query', content: 'Teamwork Graph query' },
    { key: 'status', content: 'Status' },
    { key: 'count', content: 'Results' },
    { key: 'detail', content: 'Detail' },
  ],
};

function App() {
  // `report` holds the resolver answer; `error` holds a failure message.
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);

  // Run the probe once, when the panel first renders.
  useEffect(() => {
    invoke('twgProbe')
      .then(setReport)
      .catch((e) => setError(String(e?.message ?? e)));
  }, []);

  if (error) {
    return (
      <SectionMessage appearance="error" title="Probe failed">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!report) return <Spinner label="Checking Teamwork Graph" />;

  // One table row per query result.
  const rows = report.results.map((r) => ({
    key: r.name,
    cells: [
      { key: 'query', content: r.name },
      {
        key: 'status',
        content: <Lozenge appearance={r.ok ? 'success' : 'removed'}>{r.ok ? 'ok' : 'failed'}</Lozenge>,
      },
      { key: 'count', content: String(r.count) },
      { key: 'detail', content: r.error ?? '' },
    ],
  }));

  return (
    <Stack space="space.100">
      <Text>Teamwork Graph probe for {report.issueKey}</Text>
      <DynamicTable head={HEAD} rows={rows} />
    </Stack>
  );
}

// Mount the app into the panel. ForgeReconciler is UI Kit's renderer.
ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
