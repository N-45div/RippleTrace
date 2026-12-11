// The closure gate: may this change request be closed?
//
// A regulated change should not be closed until its re-verification is done.
// Ripple Trace turns that into three checks, each one something an auditor
// would ask about:
//
//   1. A re-verification plan was approved for the change.
//   2. The approved plan still covers the impact: every item the change
//      definitely affects today has a task in the plan. (If someone added a
//      "verifies" link after approval, the new test needs a task too.)
//   3. Every plan task is done.
//
// Pure function, no network calls, so it is unit tested and shared by the
// Jira workflow validator and the preview in the issue panel.
//
// Why coverage and not the fingerprint? The validator runs without a user
// session, and Teamwork Graph can only be queried as a user. So the validator
// cannot recompute a fingerprint that includes pull requests found through
// the graph. Coverage of the Jira-side items can be checked either way, and
// it is the question that matters: "is anything affected left without a
// task?". Fingerprint drift is still shown in the panel.
import { taskItems } from '../plan/record.js';

/** How many task keys to name in a message before saying "and N more". */
const LIST_LIMIT = 5;

/**
 * @param {object} analysis      analyzeIssue() result for the change (supported: true)
 * @param {object|null} plan     the stored plan (rippletrace.plan) or null
 * @param {Map<string, {done: boolean, status: string}>} taskStatus
 *        Status of each plan task by Jira key. A task missing from the map
 *        could not be read (deleted, or hidden): it does not count as done.
 * @returns {{ ready: boolean, reasons: string[], uncovered: string[],
 *             openTasks: {key: string, status: string}[], tasks: number, done: number }}
 */
export function closureDecision(analysis, plan, taskStatus) {
  const key = analysis.root.key;
  if (!plan) {
    return {
      ready: false,
      reasons: [`No re-verification plan has been approved for ${key}. Approve one in the Ripple Trace panel first.`],
      uncovered: [],
      openTasks: [],
      tasks: 0,
      done: 0,
    };
  }

  const reasons = [];

  // 2. Coverage. Pull requests that came from Teamwork Graph are left out:
  // the validator cannot see them (see above), and the panel and the
  // validator must give the same answer.
  const planned = new Set((plan.tasks ?? []).map((t) => t.itemKey));
  const uncovered = taskItems(analysis)
    .filter((item) => item.source !== 'teamwork-graph')
    .filter((item) => !planned.has(item.key))
    .map((item) => item.key);
  if (uncovered.length) {
    reasons.push(
      `The impact has grown since approval: ${uncovered.length} affected item${uncovered.length === 1 ? ' has' : 's have'} ` +
        'no task in the approved plan. Re-approve the plan in the Ripple Trace panel.'
    );
  }

  // 3. Every task done.
  const tasks = plan.tasks ?? [];
  const openTasks = tasks
    .map((t) => ({ key: t.key, status: taskStatus.get(t.key) }))
    .filter((t) => !t.status?.done)
    .map((t) => ({ key: t.key, status: t.status?.status ?? 'not found' }));
  if (openTasks.length) {
    const names = openTasks.slice(0, LIST_LIMIT).map((t) => t.key).join(', ');
    const more = openTasks.length > LIST_LIMIT ? ` and ${openTasks.length - LIST_LIMIT} more` : '';
    const verb = openTasks.length === 1 ? 'is' : 'are';
    reasons.push(`${openTasks.length} of ${tasks.length} re-verification tasks ${verb} not done: ${names}${more}.`);
  }

  return {
    ready: reasons.length === 0,
    reasons,
    uncovered,
    openTasks,
    tasks: tasks.length,
    done: tasks.length - openTasks.length,
  };
}

/** One message for Jira's transition dialog. */
export function gateMessage(decision) {
  return `Ripple Trace: this change cannot be closed yet. ${decision.reasons.join(' ')}`;
}
