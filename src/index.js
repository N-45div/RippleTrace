// Backend entry point. Each `resolver.define` is a function the UI can call
// with `invoke('<name>', payload)` from @forge/bridge.
import Resolver from '@forge/resolver';
import { twgQueryAll, QUERIES, workItemAri, userAri } from './twg/client.js';
import { runSetupStep, listSetupProjects } from './setup/steps.js';
import { analyzeIssue } from './analysis/analyze.js';
import { approvePlan } from './plan/approve.js';
import { readPlan } from './plan/store.js';
import { findProjectGaps, listAnalysableItems } from './analysis/gaps-live.js';
import { closureFor } from './gate/check.js';
import { NODE_TYPES as T } from './engine/model.js';

const resolver = new Resolver();

// Temporary diagnostic: proves which Teamwork Graph hops work on this site for
// the current user. Results are returned to the panel and written to the logs
// (`forge logs`). Removed once the real panel lands.
resolver.define('twgProbe', async ({ context }) => {
  const cloudId = context.cloudId;
  const issue = context.extension?.issue ?? {};
  const issueAri = workItemAri(cloudId, issue.id);
  const me = userAri(context.accountId);

  const run = async (name, query, variables, field) => {
    const r = await twgQueryAll(name, query, variables, field, 1);
    return { name, ok: r.ok, count: r.nodes.length, error: r.error ?? null, sample: r.nodes.slice(0, 3) };
  };

  const results = await Promise.all([
    run('assignedWork', QUERIES.assignedWork, { userId: me }, 'atlassianUserAssignedJiraWorkItems'),
    run('userTeams', QUERIES.userTeams, { userId: me }, 'atlassianUserInTeams'),
    run('linkedPullRequests', QUERIES.linkedPullRequests, { id: issueAri }, 'jiraWorkItemLinkedExternalPullRequests'),
    run('linkedDeployments', QUERIES.linkedDeployments, { id: issueAri }, 'jiraWorkItemLinkedExternalDeployments'),
  ]);

  const report = { issueKey: issue.key, issueAri, results };
  console.log('TWG_PROBE', JSON.stringify(report));
  return report;
});

// Impact analysis for the work item the panel is open on. The key comes from
// the invocation context (set by Jira), never from the payload, so the panel
// cannot be pointed at another item.
resolver.define('analyzeIssue', async ({ payload, context }) => {
  try {
    const key = context.extension?.issue?.key;
    const analysis = await analyzeIssue(key, payload?.siteUrl, context.cloudId);
    // Attach the approved plan, if any, so the panel can show whether the
    // impact still matches what was approved (same fingerprint) or has drifted.
    const plan = analysis.supported ? await readPlan(key) : null;
    // For an approved change request, preview the workflow gate: the same
    // decision Jira's validator will make when someone tries to close it.
    const gate = plan && analysis.root.type === T.CHANGE_REQUEST ? await closureFor(analysis, plan) : null;
    return { ok: true, ...analysis, plan, gate, planMatches: Boolean(plan && plan.fingerprint === analysis.fingerprint) };
  } catch (error) {
    console.error('analyzeIssue failed', error);
    return { ok: false, error: String(error?.message ?? error) };
  }
});

// Approve the re-verification plan for the work item the panel is open on.
// The approver is the signed-in user from the invocation context.
resolver.define('approvePlan', async ({ payload, context }) => {
  try {
    return { ok: true, ...(await approvePlan(context.extension?.issue?.key, payload?.siteUrl, context.accountId, context.cloudId)) };
  } catch (error) {
    console.error('approvePlan failed', error);
    return { ok: false, error: String(error?.message ?? error) };
  }
});

// Ripple Trace page: wrap a call so failures come back as { ok: false, error }.
const answer = (name, fn) =>
  resolver.define(name, async (request) => {
    try {
      return { ok: true, ...(await fn(request)) };
    } catch (error) {
      console.error(`${name} failed`, error);
      return { ok: false, error: String(error?.message ?? error) };
    }
  });

// Traceability gaps and coverage for a whole space.
answer('projectGaps', ({ payload }) => findProjectGaps(payload?.projectKey, payload?.siteUrl));

// What-if: analyse any item without changing it. The key comes from the
// payload here, but every read runs asUser, so Jira's own permissions apply.
answer('listAnalysable', async ({ payload }) => ({ items: await listAnalysableItems(payload?.projectKey) }));
answer('analyzeKey', ({ payload, context }) => analyzeIssue(payload?.issueKey, payload?.siteUrl, context.cloudId));

// Demo setup: list candidate projects, then run one step at a time.
resolver.define('setupProjects', async () => listSetupProjects());

resolver.define('setupStep', async ({ payload }) =>
  runSetupStep({ step: payload?.step, projectKey: payload?.projectKey, siteUrl: payload?.siteUrl })
);

export const handler = resolver.getDefinitions();

// Rovo agent actions (see manifest.yml rovo:agent and action modules).
export { analyzeImpactAction, explainItemAction, findGapsAction } from './rovo/actions.js';

// Jira workflow validator: blocks closing a change request until its
// re-verification is approved and done (see manifest jira:workflowValidator).
export { validateChangeClosure } from './gate/check.js';
