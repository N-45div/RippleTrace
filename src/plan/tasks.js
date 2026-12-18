// Pure approval policy and bulk-create bookkeeping. The caller supplies Jira
// operations so even a mixed success/failure response can be tested locally.
import { taskItems } from './record.js';

export const TASK_PROPERTY = 'rippletrace.target';
export const PENDING_PROPERTY = 'rippletrace.pending';

/** Only persist the information needed to recover a task and check coverage.
 * No owner, page title, link path or Graph response belongs in the plan.
 */
export const targetFor = (item) => ({ itemKey: item.key, action: item.action, itemType: item.type });

/** Match by affected item key. A previous approval takes priority, followed
 * by children recovered after a partial create. Only uncovered items need
 * new sub-tasks. Keep older tasks even if the impact has since narrowed.
 */
export function remainingTasks(analysis, previous, children) {
  const planned = new Map((previous?.tasks ?? []).map((task) => [task.itemKey, task]));
  const recovered = [];
  const todo = [];
  for (const item of taskItems(analysis)) {
    if (planned.has(item.key)) continue;
    const child = children.find((issue) => issue.properties?.[TASK_PROPERTY]?.itemKey === item.key);
    if (child) recovered.push({ key: child.key, ...targetFor(item) });
    else todo.push(item);
  }
  return { earlier: [...planned.values()], recovered, todo };
}

/** A successful HTTP response can include failed elements. Never zip a
 * shortened list of returned keys with the input array or retry the batch.
 * Record the successful keys separately from approved plans, then let the
 * next invocation recover their actual targets from the children themselves.
 */
export async function createBatches(items, create, checkpoint) {
  const created = [];
  for (let offset = 0; offset < items.length; offset += 50) {
    const batch = items.slice(offset, offset + 50);
    const { issues = [], errors = [] } = await create(batch);
    const keys = issues.map((issue) => issue.key);
    const partial = errors.length > 0 || keys.length !== batch.length;
    if (partial || offset + batch.length < items.length) {
      await checkpoint([...created.map((task) => task.key), ...keys]);
    }
    if (partial) {
      throw new Error(`Jira created ${keys.length} of ${batch.length} tasks in this batch. Check the sub-task fields and retry approval. Existing tasks will be reused.`);
    }
    batch.forEach((item, index) => created.push({ key: keys[index], ...targetFor(item) }));
  }
  return created;
}

/** Estimate UTF-8 bytes with long task keys before creating any sub-tasks.
 * Leave room in Jira's 32 KiB property for the record URL and warnings.
 */
export function checkPlanSize(plan, todo) {
  const tasks = [...plan.tasks, ...todo.map((item) => ({ key: 'ABCDEFGHIJ-999999999999', ...targetFor(item) }))];
  if (Buffer.byteLength(JSON.stringify({ ...plan, tasks }), 'utf8') > 30 * 1024) {
    throw new Error('This plan is too large for a Jira issue property. Split the change before approving.');
  }
}

/** Each optional write is independent. Returning small operation descriptors
 * lets one bounded pool handle links, owner assignment and suspect labels.
 */
export function followUps(analysis, fresh, isWorkItem) {
  const byKey = new Map(analysis.impacted.map((item) => [item.key, item]));
  const jobs = [];
  for (const task of fresh) {
    const item = byKey.get(task.itemKey);
    if (item.owner?.accountId) jobs.push({ kind: 'assign', key: task.key, accountId: item.owner.accountId });
    if (isWorkItem(item)) jobs.push({ kind: 'link', key: task.key, itemKey: item.key });
  }
  for (const item of taskItems(analysis)) {
    if (item.type === 'testCase' && item.action === 'REVERIFY') jobs.push({ kind: 'label', key: item.key });
  }
  return jobs;
}
