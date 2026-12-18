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
    // An empty page is a valid answer. A failed/truncated page or a node
    // we couldn't interpret makes the overall deployment evidence partial.
    if (!result.ok || !result.complete || deployments.length !== result.nodes.length) incomplete = true;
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
  let unavailable = null;
  if (incomplete) {
    unavailable = deployments.length
      ? 'Some deployment information could not be read from Teamwork Graph.'
      : 'Deployment information could not be read from Teamwork Graph.';
  }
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
    let incomplete = !result?.ok || !result.complete;
    for (const node of result?.nodes ?? []) {
      if (node.__typename !== 'AtlassianTeam' || !node.id || !node.displayName) {
        incomplete = true;
        continue;
      }
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      const team = teams.get(node.id) ?? { id: node.id, name: node.displayName, items: 0, owners: [] };
      team.owners.push(owner.accountId);
      team.items += owner.items;
      teams.set(node.id, team);
    }
    // A known owner may have no visible memberships. Count a missing or
    // incomplete response separately from a successful empty connection.
    if (incomplete) unavailable += 1;
  }
  const groups = [...teams.values()].sort((a, b) => b.items - a.items || a.name.localeCompare(b.name, 'en'));
  return { groups, unavailable, ownerCount: owners.length };
}

/** The rollup already ranks teams by affected item count, then name.
 * Keep the full result available to callers while limiting both the
 * Owners & Teams tab and the Confluence record to the same five rows.
 */
export function teamPreview(teams) {
  const all = teams?.groups ?? [];
  const groups = all.slice(0, 5);
  const remaining = all.length - groups.length;
  return { groups, more: remaining ? `and ${remaining} more team${remaining === 1 ? '' : 's'}` : null };
}

/** Reuse the same evidence wording in UI Kit and the Confluence snapshot.
 * Empty results say what the user could see. Explain that limit just once
 * even when both connections were empty. No owner means no lookup ran.
 */
export function graphNotes({ deployment, teams }) {
  const noDeployments = deployment && !deployment.unavailable && !deployment.deployments.length;
  const noTeams = teams?.ownerCount > 0 && !teams.unavailable && !teams.groups.length;
  let teamNote = null;
  if (teams?.unavailable) {
    teamNote = teams.groups.length
      ? 'Some team memberships could not be read from Teamwork Graph.'
      : 'Team memberships could not be read from Teamwork Graph.';
  } else if (noTeams) {
    teamNote = 'No team memberships found in Teamwork Graph.';
  } else if (teams?.ownerCount === 0) {
    teamNote = 'No known owners to check for team memberships.';
  }

  let visibility = null;
  if (noDeployments && noTeams) visibility = 'Deployments and team memberships can exist outside the results visible here.';
  else if (noDeployments) visibility = 'A release may be deployed even when no deployment link is visible here.';
  else if (noTeams) visibility = 'Owners may belong to teams outside the results visible here.';
  return {
    deploymentNote: noDeployments ? 'No linked deployments found in Teamwork Graph.' : deployment?.unavailable,
    teamNote,
    visibility,
  };
}
