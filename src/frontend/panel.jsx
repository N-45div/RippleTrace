// Ripple Trace issue panel (UI Kit).
//
// Shows what changing this work item ripples to: which risk controls and
// hazards need safety re-assessment, which tests must be re-run, which code
// and documents need review, and why (the link path behind each item).
//
// UI Kit renders natively inside Jira, so only components exported by
// @forge/react may be used. Data comes from backend
// resolver functions, called with `invoke` from @forge/bridge.
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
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
import { ImpactSummary, ImpactTable, OwnersAndTeams, PlanProgress, NotAnalysable } from './impact.jsx';
import { countLabel, provenance } from '../engine/display.js';
import { RULESET_PROVENANCE } from '../engine/model.js';

/**
 * Preview closure with the tasks visible to the person using the panel.
 * The workflow validator checks again at transition time. A failed status
 * read leaves gate empty, with the reason shown by PlanProgress instead.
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

/** The modal compares the current user with the reporter. After approval
 * show the stored comparison, even when a different user opens the panel.
 * Neither a match nor an unknown identity disables the Approve button.
 */
function ReviewAdvice({ status }) {
  if (status === 'yes') return <Text>Independent reviewer · Yes, the approver differs from the reporter.</Text>;
  return (
    <SectionMessage appearance="warning" title="Independent review recommended">
      <Text>
        {status === 'no' ? 'The approver is also the reporter.' : 'Reviewer independence is unknown.'}
        {' '}Consider asking another reviewer. This advisory does not prevent approval.
      </Text>
    </SectionMessage>
  );
}

/** The issue panel is the one place a reviewer can approve work. Send the
 * fingerprint and proposed space they saw so the resolver can check both
 * again before writing. Jira approval can succeed even if Confluence fails.
 * In that case, offer to retry just the record while the scope still matches.
 * Pass the returned analysis to both tabs to avoid another round of reads.
 */
function PlanSection({ result, onApproved }) {
  const [confirming, setConfirming] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState(null);
  const { plan, planMatches, summary, root, destination } = result;
  const retryRecord = planMatches && !plan.record;
  const definite = summary.definite;

  const approve = async () => {
    setApproving(true);
    setError(null);
    try {
      const { siteUrl } = await view.getContext();
      const answer = await invoke('approvePlan', { siteUrl, spaceKey: destination.key, fingerprint: result.fingerprint });
      if (!answer.ok) setError(answer.error);
      else onApproved(answer);
    } catch (e) {
      setError(String(e?.message ?? e));
    }
    setConfirming(false);
    setApproving(false);
  };

  const approveButton = (label) => (
    <Button appearance="primary" onClick={() => setConfirming(true)} isDisabled={!retryRecord && definite === 0}>
      {label}
    </Button>
  );

  return (
    <Stack space="space.100">
      {plan && (
        <SectionMessage appearance={planMatches ? 'success' : 'information'} title={planMatches ? 'Re-verification plan approved' : 'Previous approval'}>
          <Inline space="space.050" alignBlock="center" shouldWrap>
            <Text>Approved by</Text>
            <User accountId={plan.accountId} />
            <Text>{`on ${plan.approvedAt.slice(0, 10)} · ${countLabel(plan.tasks.length, 'task')}`}</Text>
            {plan.record && (
              <Link href={plan.record.url} openNewTab>
                {`Change Impact Analysis record${plan.record.spaceKey ? ` in ${plan.record.spaceKey}` : ''}${plan.record.fallback ? ' (fallback space)' : ''}`}
              </Link>
            )}
          </Inline>
          {plan.recordError && <Text>{`The Confluence record could not be written: ${plan.recordError}`}</Text>}
          {!plan.record && !plan.recordError && <Text>The Confluence record has not been saved yet.</Text>}
        </SectionMessage>
      )}
      {plan && <ReviewAdvice status={result.approvedReviewer} />}
      {plan?.warnings?.length > 0 && (
        <SectionMessage appearance="warning" title="Plan saved with follow-up needed">
          {plan.warnings.map((message) => <Text key={message}>{message}</Text>)}
        </SectionMessage>
      )}
      {plan && <ClosureStatus gate={result.gate} />}

      {(!plan || !planMatches || retryRecord) && (
        <Inline space="space.100" alignBlock="center">
          {approveButton(retryRecord ? 'Retry Confluence record' : plan ? 'Re-approve plan' : 'Approve re-verification plan')}
          {!retryRecord && definite === 0 && <Text>No definitely affected items to schedule.</Text>}
        </Inline>
      )}
      {error && (
        <SectionMessage appearance="error" title="Approval failed">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <ModalTransition>
        {confirming && (
          <Modal onClose={() => !approving && setConfirming(false)}>
            <ModalHeader>
              <ModalTitle>{retryRecord ? 'Retry the Confluence record?' : 'Approve the re-verification plan?'}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                {retryRecord ? <Text>The original approval and existing tasks are kept.</Text> : (
                  <Stack space="space.100">
                    <Text>{`Create missing sub-tasks under ${root.key} for ${countLabel(definite, 'definitely affected item')}. Ripple Trace will try to assign each new task to its owner and label affected tests suspect.`}</Text>
                    <Text>Your approval and the analysis fingerprint will be recorded.</Text>
                    <ReviewAdvice status={result.reviewer} />
                  </Stack>
                )}
                {destination.error ? (
                  <SectionMessage appearance="warning" title="Confluence unavailable">
                    <Text>{destination.error} Jira approval can still proceed.</Text>
                  </SectionMessage>
                ) : (
                  <SectionMessage appearance={destination.fallback ? 'warning' : 'information'} title={`Confluence destination · ${destination.key}`}>
                    <Text>{destination.fallback ? 'The design space is unavailable. Check that this fallback space has the right audience before publishing the record.' : 'The Change Impact Analysis record will be published in this design space.'}</Text>
                  </SectionMessage>
                )}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(false)} isDisabled={approving}>
                Cancel
              </Button>
              <Button appearance="primary" onClick={approve} isDisabled={approving}>
                {approving ? 'Saving…' : retryRecord ? 'Retry record' : 'Approve'}
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}

/** Load the current issue on mount and on Re-run. Forge supplies the issue
 * key to the resolver, so the browser only has to provide the site URL.
 */
function App() {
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

  // Keep the analysis above the tabs. Switching tabs should neither repeat
  // network requests nor show owners from a different run.
  return (
    <Tabs id="ripple-trace-tabs">
      <TabList>
        <Tab>Impact</Tab>
        <Tab>Owners &amp; Teams</Tab>
      </TabList>
      <TabPanel>
        <Box paddingBlock="space.100">
          <Stack space="space.200">
            <ImpactSummary result={result} />
            <PlanProgress result={result} />
            <PlanSection result={result} onApproved={setResult} />
            <ImpactTable result={result} />
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Button appearance="subtle" onClick={run} isDisabled={loading}>
                {loading ? 'Re-running…' : 'Re-run'}
              </Button>
              <Text>{provenance(result)}</Text>
            </Inline>
            <Text size="small">{RULESET_PROVENANCE}</Text>
          </Stack>
        </Box>
      </TabPanel>
      <TabPanel>
        <Box paddingBlock="space.100">
          <OwnersAndTeams result={result} />
        </Box>
      </TabPanel>
    </Tabs>
  );
}

ForgeReconciler.render(<App />);
