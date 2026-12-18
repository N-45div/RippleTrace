// The closure gate, wired to Jira.
//
// `validateChangeClosure` is a Jira workflow validator (manifest:
// jira:workflowValidator). A Jira admin adds it to the transition that closes
// a change request, e.g. "Done". Jira then calls it every time someone tries
// that transition, and blocks the transition with our message if we answer
// { result: false }.
//
// Identity: Jira calls validators without a user session, so this code reads
// Jira as the app (runAsApp). It only reads, and its message names nothing the
// user could not already see: counts, and the keys of the change's own
// sub-tasks.
import { route } from '@forge/api';
import { jira, mapLimit, runAsApp } from '../platform/rest.js';
import { analyzeIssue } from '../analysis/analyze.js';
import { taskStatus } from '../plan/progress.js';
import { readPlan } from '../plan/store.js';
import { nodeTypeOfIssueType } from '../jira/schema.js';
import { NODE_TYPES as T } from '../engine/model.js';
import { closureDecision, gateMessage } from './decide.js';

// The bulk fetch endpoint reads at most 100 work items per call.
const BULK_LIMIT = 100;

/**
 * Status of each plan task: Map key -> { done, status }. A task Jira does
 * not return (deleted, or not visible) is simply absent from the map, and the
 * decision treats it as not done.
 */
export async function readTaskStatuses(taskKeys) {
  const statuses = new Map();
  const batches = [];
  for (let i = 0; i < taskKeys.length; i += BULK_LIMIT) {
    batches.push(taskKeys.slice(i, i + BULK_LIMIT));
  }
  await mapLimit(batches, 4, async (issueIdsOrKeys) => {
    const answer = await jira('Read plan tasks', route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      body: { issueIdsOrKeys, fields: ['status'] },
    });
    for (const issue of answer.issues ?? []) {
      statuses.set(issue.key, taskStatus(issue));
    }
  });
  return statuses;
}

/** Use the panel's status snapshot if it already read the tasks. The
 * validator and Rovo call this directly and need their own status read.
 * All three use the same decision rules in decide.js.
 */
export async function closureFor(analysis, plan, taskStatuses) {
  const statuses = taskStatuses ?? await readTaskStatuses((plan?.tasks ?? []).map((t) => t.key));
  return closureDecision(analysis, plan, statuses);
}

/**
 * Jira workflow validator. `args` is { issue: { id, key }, transition, user, context }.
 * Answers { result: true } to allow the transition, or { result: false, errorMessage }.
 */
export async function validateChangeClosure(args) {
  const issueKey = args?.issue?.key;
  const started = Date.now();
  try {
    return await runAsApp(async () => {
      // Cheap check first: only change requests are gated, and a workflow is
      // often shared by many work types.
      const issue = await jira('Read work type', route`/rest/api/3/issue/${issueKey}?fields=issuetype`);
      if (nodeTypeOfIssueType(issue.fields?.issuetype?.name) !== T.CHANGE_REQUEST) return { result: true };

      // No site URL (no links needed) and no cloudId: Teamwork Graph needs a
      // user, so it is skipped here; decide.js accounts for that.
      const analysis = await analyzeIssue(issueKey, '', undefined);
      if (!analysis.supported) return { result: true };

      const decision = await closureFor(analysis, await readPlan(issueKey));
      console.info('GATE', JSON.stringify({ issueKey, ready: decision.ready, tasks: decision.tasks, done: decision.done, uncovered: decision.uncovered.length, ms: Date.now() - started }));
      return decision.ready ? { result: true } : { result: false, errorMessage: gateMessage(decision) };
    });
  } catch (error) {
    // Fail closed: a safety gate that cannot check must not wave a change
    // through. The message says what to do instead of failing silently.
    console.error('GATE failed', issueKey, error);
    return {
      result: false,
      errorMessage: `Ripple Trace could not check whether this change may be closed (${String(error?.message ?? error).slice(0, 200)}). Try again in a moment; if it keeps failing, ask your Jira admin.`,
    };
  }
}
