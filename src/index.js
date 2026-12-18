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
import { planProgress } from './plan/progress.js';
import { closureFor, readTaskStatuses } from './gate/check.js';
import { NODE_TYPES as T } from './engine/model.js';

const resolver = new Resolver();

// Both UI entry points use the same plan snapshot. Read statuses even for a
// Requirement or Risk Control, where Jira's workflow gate does not apply.
async function analysisWithPlan(key, siteUrl, cloudId) {
  const analysis = await analyzeIssue(key, siteUrl, cloudId);
  if (!analysis.supported) return analysis;
  const plan = await readPlan(key);
  if (!plan) return { ...analysis, plan: null };

  const statuses = await readTaskStatuses((plan.tasks ?? []).map((task) => task.key));
  const gate = analysis.root.type === T.CHANGE_REQUEST ? await closureFor(analysis, plan, statuses) : null;
  return { ...analysis, plan, gate, ...planProgress(analysis, plan, statuses) };
}

// Impact analysis for the work item the panel is open on. The key comes from
// the invocation context (set by Jira), never from the payload, so the panel
// cannot be pointed at another item.
resolver.define('analyzeIssue', async ({ payload, context }) => {
  try {
    const key = context.extension?.issue?.key;
    const [result, destination] = await Promise.all([
      analysisWithPlan(key, payload?.siteUrl, context.cloudId),
      recordDestination(key.split('-')[0]),
    ]);
    const review = reviewerDecision(context.accountId, result.root.reporterAccountId);
    return { ok: true, ...result, destination, reviewer: reviewerStatus(review), approvedReviewer: reviewerStatus(result.plan ?? {}) };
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
    return { ok: true, ...result };
  } catch (error) {
    console.error('approvePlan failed', { issueKey: context.extension?.issue?.key });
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

// Project overviews read saved plans and live statuses in bulk.
answer('changeRequests', ({ payload }) => changeRequests(payload?.projectKey, payload?.siteUrl));
answer('projectGaps', ({ payload }) => findProjectGaps(payload?.projectKey, payload?.siteUrl));

// What-if: analyse any item without changing it. The key comes from the
// payload here, but every read runs asUser, so Jira's own permissions apply.
answer('listAnalysable', async ({ payload }) => ({ items: await listAnalysableItems(payload?.projectKey) }));
answer('analyzeKey', ({ payload, context }) => analysisWithPlan(payload?.issueKey, payload?.siteUrl, context.cloudId));

// Demo setup: list candidate projects, then run one step at a time.
resolver.define('setupProjects', async () => listSetupProjects());

resolver.define('setupStep', async ({ payload }) =>
  runSetupStep({ step: payload?.step, projectKey: payload?.projectKey, siteUrl: payload?.siteUrl })
);

export const handler = resolver.getDefinitions();

// Rovo agent actions (see manifest.yml rovo:agent and action modules).
export { analyzeImpactAction, explainItemAction, findGapsAction, checkClosureGateAction } from './rovo/actions.js';

// Jira workflow validator: blocks closing a change request until its
// re-verification is approved and done (see manifest jira:workflowValidator).
export { validateChangeClosure } from './gate/check.js';
