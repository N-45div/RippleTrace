import { labelOf } from '../engine/display.js';
import { taskItems } from './record.js';

/** Convert Jira's status field once. A workflow may call its final state
 * "Closed" or "Resolved", so only the status category proves completion.
 */
export function taskStatus(issue) {
  const status = issue.fields?.status;
  return { done: status?.statusCategory?.key === 'done', status: status?.name ?? 'unknown' };
}

/** Old plans only store item keys. When the page or PR has disappeared,
 * the Jira task is the best remaining human-readable reference to it.
 */
function previousLabel(task) {
  if (task.itemKey.startsWith('page:')) return `Design page (task ${task.key})`;
  if (task.itemKey.startsWith('pr:')) return `Pull request (task ${task.key})`;
  return task.itemKey;
}

/** Compare scope separately from the hash. A new path can change the hash
 * even if the list of tasks stays the same. Retained historical tasks still
 * count towards completion, just as they do in the workflow validator.
 */
export function planProgress(analysis, plan, statuses) {
  const tasks = plan.tasks ?? [];
  const planned = new Map(tasks.map((t) => [t.itemKey, t]));
  const current = new Set(taskItems(analysis).map((item) => item.key));
  const added = [...current].filter((key) => !planned.has(key));
  const removed = [...planned.keys()].filter((key) => !current.has(key));
  const labels = new Map(analysis.impacted.map((item) => [item.key, labelOf(item)]));
  const done = tasks.filter((t) => statuses.get(t.key)?.done).length;

  // Maps are not JSON-serializable across the Forge bridge. Include a row
  // even for a hidden/deleted task, without guessing its workflow status.
  const taskStatuses = Object.fromEntries(tasks.map(({ key }) => [
    key, statuses.get(key) ?? { done: false, status: 'Unavailable' },
  ]));
  return {
    planMatches: plan.fingerprint === analysis.fingerprint,
    taskStatuses,
    progress: { done, total: tasks.length, ratio: tasks.length ? done / tasks.length : 0 },
    drift: {
      added, removed,
      addedLabels: added.map((key) => labels.get(key)),
      removedLabels: removed.map((key) => labels.get(key) ?? previousLabel(planned.get(key))),
    },
  };
}
