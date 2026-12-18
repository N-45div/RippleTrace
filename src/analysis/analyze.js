// Run an impact analysis on live Jira data, as the current user.
//
// Because every read goes through asUser(), the analysis only sees what the
// person looking at the panel may see. That is the right behaviour for a
// regulated team: nobody learns about items they cannot open, and the result
// says how many items it could read so a gap is visible rather than silent.
import { route } from '@forge/api';
import { jira, mapLimit, isRunningAsApp } from '../platform/rest.js';
import { siteOrigin } from '../platform/site.js';
import { createJiraGraphProvider, ISSUE_FIELDS } from '../jira/graph-provider.js';
import { twgQueryAll, QUERIES, workItemAri, pageAri, userAri } from '../twg/client.js';
import { displayItems } from '../engine/display.js';
import { computeImpact, summarize } from '../engine/impact.js';
import { deploymentContext, deploymentKeys, teamRollup } from '../engine/context.js';
import { NODE_TYPES as T, NODE_TYPE_LABELS, RULESET_VERSION } from '../engine/model.js';

// The engine looks at most this many hops away from the change. Preloading
// one more layer means every neighbour the engine asks about is cached.
const MAX_DEPTH = 4;

// Item types an analysis can start from.
export const ANALYSABLE = Object.freeze([T.CHANGE_REQUEST, T.REQUIREMENT, T.RISK_CONTROL]);

// Jira keys look like ABC-123. Checked before a key from the panel is used.
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-[0-9]+$/;

/** Count one Teamwork Graph call in `stats` (shown in the panel as provenance). */
function track(stats, result) {
  stats.queries += 1;
  if (result.ok && result.complete) stats.ok += 1;
  else stats.failed += 1;
  return result;
}

/**
 * Live provider whose HTTP calls run as the current user. With a `cloudId`,
 * requirements also get their linked pull requests from Teamwork Graph; a
 * failed graph call just means no extra pull requests, never a failed analysis.
 */
export function createLiveProvider(siteUrl, cloudId, twgStats) {
  return createJiraGraphProvider({
    siteUrl,
    fetchIssues: async (keys) =>
      (
        await jira('Read work items', route`/rest/api/3/issue/bulkfetch`, {
          method: 'POST',
          body: { issueIdsOrKeys: keys, fields: ISSUE_FIELDS },
        })
      ).issues ?? [],
    fetchRemoteLinks: async (key) => jira(`Read links of ${key}`, route`/rest/api/3/issue/${key}/remotelink`),
    fetchLinkedPullRequests: cloudId
      ? async ({ id }) => {
          const r = track(
            twgStats,
            await twgQueryAll('linkedPullRequests', QUERIES.linkedPullRequests, { id: workItemAri(cloudId, id) }, 'jiraWorkItemLinkedExternalPullRequests', 2)
          );
          const prs = r.nodes.filter((n) => n.__typename === 'ExternalPullRequest');
          twgStats.pullRequests += prs.length;
          return prs;
        }
      : undefined,
  });
}

/** Owners of a Confluence page from Teamwork Graph ([{ accountId, name }]). */
async function pageOwners(cloudId, pageId, twgStats) {
  const r = track(twgStats, await twgQueryAll('pageOwners', QUERIES.pageOwners, { id: pageAri(cloudId, pageId) }, 'confluencePageOwners', 1));
  return r.nodes.filter((n) => n.__typename === 'AtlassianUser');
}

/** Independent graph calls overlap. Only newly discovered page owners
 * need a second pass for team membership. Deduplicate by account, including
 * people who both own a page and appear as an assignee or PR author.
 */
async function enrichContext(result, provider, cloudId, stats) {
  const memberships = new Map();
  // Cache the whole response, including incomplete reads. A page owner who
  // also owns a Jira item should be counted once and queried only once.
  const readTeams = (owners) => mapLimit(
    owners.filter((owner) => owner.accountId && !memberships.has(owner.accountId)), 4,
    async ({ accountId }) => {
      const response = await twgQueryAll('userTeams', QUERIES.userTeams, { userId: userAri(accountId) }, 'atlassianUserInTeams', 1);
      memberships.set(accountId, track(stats, response));
    }
  );
  // Graph takes the numeric Jira issue ID inside an ARI. A missing ID means
  // we could not run the query, so it must never count as an empty result.
  const readDeployments = async (key) => {
    const id = provider.issueId(key);
    if (!id) return { key, result: { ok: false, nodes: [] } };
    const response = await twgQueryAll('linkedDeployments', QUERIES.linkedDeployments,
      { id: workItemAri(cloudId, id) }, 'jiraWorkItemLinkedExternalDeployments', 1);
    return { key, result: track(stats, response) };
  };
  const pages = result.impacted.filter((item) => item.type === T.DESIGN_PAGE);
  const [enriched, deployments] = await Promise.all([
    provider.enrichPageOwners((pageId) => pageOwners(cloudId, pageId, stats), new Set(pages.map((p) => p.key))),
    mapLimit(deploymentKeys(result), 4, readDeployments),
    readTeams(result.summary.owners),
  ]);
  stats.pageOwners = enriched;
  if (enriched) {
    // Only update display metadata. The scope and fingerprint were already
    // computed from the links before the first team request started.
    for (const page of pages) page.owner = (await provider.getNode(page.key)).owner;
    result.summary = summarize(result.impacted, result.changed);
    await readTeams(result.summary.owners);
  }
  return { deployment: deploymentContext(deployments), teams: teamRollup(result.summary.owners, memberships) };
}

/**
 * Analyse the impact of changing `issueKey`.
 * Answers { supported: false, root } for item types that cannot start an
 * analysis, otherwise the analysis plus some load statistics.
 */
export async function analyzeIssue(issueKey, siteUrl, cloudId) {
  if (!ISSUE_KEY.test(issueKey ?? '')) throw new Error(`"${issueKey}" is not a Jira work item key.`);
  const started = Date.now();
  const twg = { queries: 0, ok: 0, failed: 0, pullRequests: 0, pageOwners: 0 };
  // The validator has no user context, even if a future caller passes an ID.
  const graphSite = isRunningAsApp() ? undefined : cloudId;
  const provider = createLiveProvider(siteUrl ? siteOrigin(siteUrl) : '', graphSite, twg);

  const loaded = await provider.preload(issueKey, MAX_DEPTH + 1);
  const root = await provider.getNode(issueKey);
  if (!root) throw new Error(`Work item ${issueKey} could not be read.`);
  if (!ANALYSABLE.includes(root.type)) {
    return { supported: false, root: { key: root.key, title: root.title, typeLabel: NODE_TYPE_LABELS[root.type] ?? null } };
  }

  const result = await computeImpact(issueKey, provider, { maxDepth: MAX_DEPTH });
  const context = graphSite ? await enrichContext(result, provider, graphSite, twg) : {};
  return {
    supported: true,
    ruleset: RULESET_VERSION,
    root: { ...result.root, reporterAccountId: root.reporterAccountId, typeLabel: NODE_TYPE_LABELS[result.root.type] },
    ...displayItems(result),
    ...context,
    summary: result.summary,
    fingerprint: result.fingerprint,
    stats: { workItemsRead: loaded, ms: Date.now() - started, teamworkGraph: twg },
  };
}
