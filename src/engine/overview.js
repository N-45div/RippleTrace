// Project-wide view of existing approvals and live task status. A task count
// alone cannot determine whether a plan still covers the current impact.
import { PLAN_PROPERTY } from '../plan/record.js';
import { reviewerStatus } from '../plan/reviewer.js';

/** Jira search omits the property when no plan has been saved. */
const planFor = (issue) => issue.properties?.[PLAN_PROPERTY];
const STAGES = ['Awaiting plan', 'Tasks open', 'Tasks done', 'No tasks'];

/** Fetch shared task keys once across the whole overview. */
export function overviewTaskKeys(issues) {
  const tasks = issues.flatMap((issue) => planFor(issue)?.tasks ?? []);
  return [...new Set(tasks.map((task) => task.key))];
}

/** Use the saved task list, including tasks retained from earlier approvals.
 * A missing status leaves work outstanding. Only the issue analysis can
 * determine whether this list still covers the current scope.
 */
function changeRow(issue, statuses, site) {
  const plan = planFor(issue);
  const tasks = plan?.tasks ?? [];
  const done = tasks.filter((task) => statuses.get(task.key)?.done).length;
  const unavailable = tasks.filter((task) => !statuses.has(task.key)).length;
  let stage = 'Awaiting plan';
  if (plan) {
    if (!tasks.length) stage = 'No tasks';
    else stage = done === tasks.length ? 'Tasks done' : 'Tasks open';
  }
  const fields = issue.fields ?? {};
  return {
    key: issue.key,
    title: fields.summary || issue.key,
    url: `${site}/browse/${issue.key}`,
    assignee: fields.assignee?.displayName ?? 'Unassigned',
    status: fields.status?.name ?? 'Unknown',
    approved: Boolean(plan),
    approvedOn: plan?.approvedAt?.slice(0, 10),
    independent: reviewerStatus(plan ?? {}),
    recordUrl: plan?.record?.url,
    recordError: Boolean(plan?.recordError),
    stage,
    total: tasks.length,
    done,
    unavailable,
    ratio: tasks.length ? done / tasks.length : 0,
  };
}

/** Derive both the chart and totals from the visible rows. Keep zero-count
 * stages so the order of the bars is stable when the view is refreshed.
 */
export function changeOverview(issues, statuses, site) {
  const rows = issues.map((issue) => changeRow(issue, statuses, site));
  const approved = rows.filter((row) => row.approved).length;
  const outstanding = rows.reduce((sum, row) => sum + row.total - row.done, 0);
  const chart = STAGES.map((stage) => ({ stage, requests: rows.filter((row) => row.stage === stage).length }));
  return { rows, chart, total: rows.length, approved, awaiting: rows.length - approved, outstanding };
}
