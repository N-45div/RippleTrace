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
  Inline,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  User,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import { ImpactSummary, ImpactTable, NotAnalysable, provenance } from './impact.jsx';

/**
 * Approval state: approve the plan (with confirmation), show an approved
 * plan, or warn that the impact drifted since it was approved.
 */
/**
 * Whether the change may be closed, as the workflow gate will decide it.
 * Shown under an approved plan so nobody is surprised by a blocked transition.
 */
function ClosureStatus({ gate }) {
  if (!gate) return null;
  if (gate.ready) {
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance="success">ready to close</Lozenge>
        <Text>{`All ${gate.tasks} re-verification tasks are done, so the workflow gate will let this change close.`}</Text>
      </Inline>
    );
  }
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Lozenge appearance="moved">closing blocked</Lozenge>
      <Text>{gate.reasons.join(' ')}</Text>
    </Inline>
  );
}

function PlanSection({ result, onApproved }) {
  const [confirming, setConfirming] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState(null);
  const { plan, planMatches, summary, root } = result;
  const definite = summary.definite;

  const approve = async () => {
    setApproving(true);
    setError(null);
    try {
      const { siteUrl } = await view.getContext();
      const answer = await invoke('approvePlan', { siteUrl });
      if (!answer.ok) setError(answer.error);
      else {
        setConfirming(false);
        await onApproved();
      }
    } catch (e) {
      setError(String(e?.message ?? e));
    }
    setApproving(false);
  };

  const approveButton = (label) => (
    <Button appearance="primary" onClick={() => setConfirming(true)} isDisabled={definite === 0}>
      {label}
    </Button>
  );

  return (
    <Stack space="space.100">
      {plan && planMatches && (
        <SectionMessage appearance="success" title="Re-verification plan approved">
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text>Approved by</Text>
            <User accountId={plan.accountId} />
            <Text>{`on ${plan.approvedAt.slice(0, 10)} · ${plan.tasks.length} task${plan.tasks.length === 1 ? '' : 's'}`}</Text>
            {plan.record && (
              <Link href={plan.record.url} openNewTab>
                Change Impact Analysis record
              </Link>
            )}
          </Inline>
          {plan.recordError && <Text>{`The Confluence record could not be written: ${plan.recordError}`}</Text>}
        </SectionMessage>
      )}
      {plan && <ClosureStatus gate={result.gate} />}
      {plan && !planMatches && (
        <SectionMessage appearance="warning" title="Impact changed since the plan was approved">
          <Text>
            {`The links behind this analysis changed after approval on ${plan.approvedAt.slice(0, 10)} (fingerprint ${plan.fingerprint.slice(0, 12)} is now ${result.fingerprint.slice(0, 12)}). Review the items below and approve again; existing tasks are kept.`}
          </Text>
        </SectionMessage>
      )}
      {(!plan || !planMatches || plan.recordError) && (
        <Inline space="space.100" alignBlock="center">
          {approveButton(plan ? 'Re-approve plan' : 'Approve re-verification plan')}
          {definite === 0 && <Text>Nothing definitely affected, so no plan is needed.</Text>}
        </Inline>
      )}
      {error && (
        <SectionMessage appearance="error" title="Approval failed">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <ModalTransition>
        {confirming && (
          <Modal onClose={() => setConfirming(false)}>
            <ModalHeader>
              <ModalTitle>Approve the re-verification plan?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>
                  {`This creates a sub-task under ${root.key} for each of the ${definite} definitely affected items (skipping any that already have one), and a Change Impact Analysis record in Confluence.`}
                </Text>
                <Text>You are recorded as the approver, with the analysis fingerprint.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)} isDisabled={approving}>
                Cancel
              </Button>
              <Button appearance="primary" onClick={approve} isDisabled={approving}>
                {approving ? 'Approving…' : 'Approve'}
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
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
  if (!result.supported) return <NotAnalysable root={result.root} />;

  return (
    <Stack space="space.200">
      <ImpactSummary result={result} />
      <PlanSection result={result} onApproved={run} />
      <ImpactTable items={result.impacted} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="subtle" onClick={run} isDisabled={loading}>
          {loading ? 'Re-running…' : 'Re-run'}
        </Button>
        <Text>{provenance(result)}</Text>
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
