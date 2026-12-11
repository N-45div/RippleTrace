// Run an impact analysis on live Jira data, as the current user.
//
// Because every read goes through asUser(), the analysis only sees what the
// person looking at the panel may see. That is the right behaviour for a
// regulated team: nobody learns about items they cannot open, and the result
// says how many items it could read so a gap is visible rather than silent.
import { route } from '@forge/api';
import { jira } from '../platform/rest.js';
import { siteOrigin } from '../platform/site.js';
import { createJiraGraphProvider, ISSUE_FIELDS } from '../jira/graph-provider.js';
import { twgQueryAll, QUERIES, workItemAri, pageAri } from '../twg/client.js';
import { computeImpact } from '../engine/impact.js';
import { NODE_TYPES as T, NODE_TYPE_LABELS, RULESET_VERSION, EDGE_LABELS } from '../engine/model.js';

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
  if (result.ok) stats.ok += 1;
  else {
    stats.failed += 1;
    stats.lastError = result.error;
  }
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

/** Slim an engine item down to what the UI shows (the full path stays in the fingerprint). */
function forDisplay(item) {
  return {
    key: item.key,
    type: item.type,
    typeLabel: NODE_TYPE_LABELS[item.type] ?? 'Item',
    title: item.title,
    url: item.url,
    owner: item.owner,
    action: item.action,
    actionLabel: item.actionLabel,
    // Short verb for plan task titles ("Re-verify", "Re-review"); null for
    // the changed items themselves, which need no task.
    taskVerb: item.taskVerb,
    reference: item.reference,
    // 'teamwork-graph' for pull requests found through Teamwork Graph. The
    // workflow gate cannot query the graph, so it needs to tell them apart.
    source: item.source ?? 'jira',
    conditional: item.conditional,
    via: item.via,
    depth: item.depth,
    why: item.why,
    // The chain of links behind this item, e.g. ["AUR-5 implements AUR-20",
    // "AUR-20 mitigates AUR-17"]. Each step reads from the item reached so far.
    trail: item.path.map((step) => `${step.from} ${EDGE_LABELS[step.kind]?.[step.dir] ?? step.kind} ${step.to}`),
  };
}

/**
 * Analyse the impact of changing `issueKey`.
 * Answers { supported: false, root } for item types that cannot start an
 * analysis, otherwise the analysis plus some load statistics.
 */
export async function analyzeIssue(issueKey, siteUrl, cloudId) {
  if (!ISSUE_KEY.test(issueKey ?? '')) throw new Error(`"${issueKey}" is not a Jira work item key.`);
  const started = Date.now();
  const twg = { queries: 0, ok: 0, failed: 0, pullRequests: 0, pageOwners: 0, lastError: null };
  const provider = createLiveProvider(siteUrl ? siteOrigin(siteUrl) : '', cloudId, twg);

  const loaded = await provider.preload(issueKey, MAX_DEPTH + 1);
  if (cloudId) {
    // Who owns each affected design page, so its re-review has a name on it.
    twg.pageOwners = await provider.enrichPageOwners((pageId) => pageOwners(cloudId, pageId, twg));
  }
  const root = await provider.getNode(issueKey);
  if (!root) throw new Error(`Work item ${issueKey} could not be read.`);
  if (!ANALYSABLE.includes(root.type)) {
    return { supported: false, root: { key: root.key, title: root.title, typeLabel: NODE_TYPE_LABELS[root.type] ?? null } };
  }

  const result = await computeImpact(issueKey, provider, { maxDepth: MAX_DEPTH });
  return {
    supported: true,
    ruleset: RULESET_VERSION,
    root: { ...result.root, typeLabel: NODE_TYPE_LABELS[result.root.type] },
    changed: result.changed.map(forDisplay),
    impacted: result.impacted.map(forDisplay),
    summary: result.summary,
    fingerprint: result.fingerprint,
    stats: { workItemsRead: loaded, ms: Date.now() - started, teamworkGraph: twg },
  };
}
