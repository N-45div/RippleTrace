import { searchRippleItems } from '../jira/search.js';
import { readTaskStatuses } from '../gate/check.js';
import { siteOrigin } from '../platform/site.js';
import { NODE_TYPES } from '../engine/model.js';
import { PLAN_PROPERTY } from '../plan/record.js';
import { changeOverview, overviewTaskKeys } from '../engine/overview.js';

// One search returns the plan properties with the work items. Avoid a
// separate property read and full impact walk per row. Request one extra
// item to disclose when a large space has more results than this snapshot.
const LIMIT = 100;

/** Read plans and statuses for the requests this user can see. Pass a
 * single status map to the overview so the chart agrees with the rows.
 */
export async function changeRequests(projectKey, siteUrl) {
  const site = siteOrigin(siteUrl);
  const issues = await searchRippleItems(projectKey, {
    nodeTypes: [NODE_TYPES.CHANGE_REQUEST],
    fields: ['summary', 'assignee', 'status'],
    max: LIMIT + 1,
    properties: [PLAN_PROPERTY],
  });
  const visible = issues.slice(0, LIMIT);
  const statuses = await readTaskStatuses(overviewTaskKeys(visible));
  return { ...changeOverview(visible, statuses, site), truncated: issues.length > LIMIT };
}
