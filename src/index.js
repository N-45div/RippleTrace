// Backend entry point. Each `resolver.define` is a function the UI can call
// with `invoke('<name>', payload)` from @forge/bridge.
import Resolver from '@forge/resolver';
import { runSetupStep, listSetupProjects } from './setup/steps.js';
import { analyzeIssue } from './analysis/analyze.js';
import { approvePlan, recordDestination } from './plan/approve.js';
import { reviewerDecision, reviewerStatus } from './plan/reviewer.js';
import { readPlan } from './plan/store.js';
import { findProjectGaps, listAnalysableItems } from './analysis/gaps-live.js';
import { changeRequests } from './analysis/overview-live.js';
import { withPlan } from './analysis/plan-view.js';

const resolver = new Resolver();

/** The what-if picker's read path. Unsupported issue types need only an
 * explanation, so skip plan and task reads for them.
 */
async function analysisWithPlan(key, siteUrl, cloudId) {
  const analysis = await analyzeIssue(key, siteUrl, cloudId);
  if (!analysis.supported) return analysis;
  return withPlan(analysis, await readPlan(key));
}

/** Compare the current reviewer for the confirmation dialog and preserve
 * the approval-time result separately for people inspecting a saved plan.
 */
function panelResult(result, accountId) {
  const review = reviewerDecision(accountId, result.root.reporterAccountId);
  return { ok: true, ...result, reviewer: reviewerStatus(review), approvedReviewer: reviewerStatus(result.plan ?? {}) };
}

// Impact analysis for the work item the panel is open on. The key comes from
// the invocation context (set by Jira), never from the payload, so the panel
// cannot be pointed at another item.
resolver.define('analyzeIssue', async ({ payload, context }) => {
  try {
    const key = context.extension?.issue?.key;
    const analysis = await analyzeIssue(key, payload?.siteUrl, context.cloudId);
    // Tests, hazards and ordinary work items only get an explanation. They
    // cannot be approved, so don't search Confluence for a record space.
    if (!analysis.supported) return panelResult(analysis, context.accountId);
    const [result, destination] = await Promise.all([
      readPlan(key).then((plan) => withPlan(analysis, plan)),
      recordDestination(key.split('-')[0]),
    ]);
    return panelResult({ ...result, destination }, context.accountId);
  } catch (error) {
    console.error('analyzeIssue failed', error);
    return { ok: false, error: String(error?.message ?? error) };
  }
});

// Approve the re-verification plan for the work item the panel is open on.
// The approver is the signed-in user from the invocation context.
resolver.define('approvePlan', async ({ payload, context }) => {
  try {
    const result = await approvePlan(
      context.extension?.issue?.key, payload?.siteUrl, context.accountId, context.cloudId, payload?.spaceKey, payload?.fingerprint
    );
    return panelResult(result, context.accountId);
  } catch (error) {
    // Keep request payloads, user identity and the error stack out of Forge logs.
    console.error({ issueKey: context.extension?.issue?.key, message: error.message });
    return { ok: false, error: String(error?.message ?? error) };
  }
});

/** Give the global page a consistent success or error object across the
 * Forge bridge, which serializes the resolver result as JSON.
 */
const answer = (name, fn) =>
  resolver.define(name, async (request) => {
    try {
      return { ok: true, ...(await fn(request)) };
    } catch (error) {
      console.error(`${name} failed`, error);
      return { ok: false, error: String(error?.message ?? error) };
    }
  });

// Project overviews read saved plans and live statuses in bulk.
answer('changeRequests', ({ payload }) => changeRequests(payload?.projectKey, payload?.siteUrl));
answer('projectGaps', ({ payload }) => findProjectGaps(payload?.projectKey, payload?.siteUrl));

// What-if: analyse any item without changing it. The key comes from the
// payload here, but every read runs asUser, so Jira's own permissions apply.
answer('listAnalysable', async ({ payload }) => ({ items: await listAnalysableItems(payload?.projectKey) }));
answer('analyzeKey', ({ payload, context }) => analysisWithPlan(payload?.issueKey, payload?.siteUrl, context.cloudId));

// Demo setup: list candidate projects, then run one step at a time.
resolver.define('setupProjects', async () => listSetupProjects());

// Only Forge can supply the account used for demo assignment. Ignore any
// account ID a caller sends in the UI payload.
resolver.define('setupStep', async ({ payload, context }) =>
  runSetupStep({ step: payload?.step, projectKey: payload?.projectKey, siteUrl: payload?.siteUrl, accountId: context.accountId })
);

export const handler = resolver.getDefinitions();

// Rovo agent actions (see manifest.yml rovo:agent and action modules).
export { analyzeImpactAction, explainItemAction, findGapsAction, checkClosureGateAction } from './rovo/actions.js';

// Jira workflow validator: blocks closing a change request until its
// re-verification is approved and done (see manifest jira:workflowValidator).
export { validateChangeClosure } from './gate/check.js';
