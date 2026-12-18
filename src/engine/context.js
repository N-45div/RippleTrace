// Read-only evidence. None of these fields is input to a scope rule, the
// analysis hash or the workflow gate.
import { NODE_TYPES as T } from './model.js';

/** Check the root, direct changes and definitely affected requirements and
 * controls. The root is also in changed for a single-item analysis.
 */
export function deploymentKeys({ root, changed, impacted }) {
  const related = impacted.filter((item) =>
    !item.conditional && (item.type === T.REQUIREMENT || item.type === T.RISK_CONTROL)
  );
  return [...new Set([root, ...changed, ...related].map((item) => item.key))];
}

/** The same external deployment may be linked to several Jira work items.
 * Count it once and keep the keys for the warning. The enum names come from
 * https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/ExternalDeployment/
 * Success is evidence of a deployment, not proof of what is running now.
 */
export function deploymentContext(results) {
  const byId = new Map();
  let incomplete = !results.length;
  for (const { key, result } of results) {
    const deployments = result.nodes.filter((node) => node.__typename === 'ExternalDeployment' && node.id);
    if (!result.ok || !result.complete || !deployments.length) incomplete = true;
    for (const node of deployments) {
      if (!byId.has(node.id)) {
        byId.set(node.id, {
          name: node.displayName || 'Deployment', url: node.url,
          state: node.state || 'UNKNOWN', environment: node.environment?.type,
          environmentName: node.environment?.displayName, keys: [],
        });
      }
      const entry = byId.get(node.id);
      if (!entry.keys.includes(key)) entry.keys.push(key);
      if (!entry.environment || entry.state === 'UNKNOWN') incomplete = true;
    }
  }
  const deployments = [...byId.values()];
  const production = deployments.filter((d) => d.environment === 'PRODUCTION');
  const successful = production.filter((d) => d.state === 'SUCCESSFUL').length;
  const inProgress = production.filter((d) => d.state === 'IN_PROGRESS').length;
  const warning = successful || inProgress
    ? `Teamwork Graph links this impact to production deployments (${successful} successful, ${inProgress} in progress). Check the running version and rollback plan before release.`
    : null;
  const unavailable = !deployments.length
    ? 'Deployment information could not be read from Teamwork Graph.'
    : incomplete ? 'Some deployment information could not be read from Teamwork Graph.' : null;
  return { deployments, warning, unavailable };
}

/** Count affected items once per team and owner. An owner can belong to
 * multiple teams, so the team totals can legitimately overlap.
 */
export function teamRollup(owners, memberships) {
  const teams = new Map();
  let unavailable = 0;
  for (const owner of owners) {
    const result = memberships.get(owner.accountId);
    const seen = new Set();
    for (const node of result?.nodes ?? []) {
      if (node.__typename !== 'AtlassianTeam' || !node.id || !node.displayName || seen.has(node.id)) continue;
      seen.add(node.id);
      const team = teams.get(node.id) ?? { id: node.id, name: node.displayName, items: 0, owners: [] };
      team.owners.push(owner.accountId);
      team.items += owner.items;
      teams.set(node.id, team);
    }
    if (!seen.size || !result.ok || !result.complete) unavailable += 1;
  }
  const groups = [...teams.values()].sort((a, b) => b.items - a.items || a.name.localeCompare(b.name, 'en'));
  return { groups, unavailable };
}
