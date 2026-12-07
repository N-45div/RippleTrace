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
import { computeImpact } from '../engine/impact.js';
import { NODE_TYPES as T, NODE_TYPE_LABELS, RULESET_VERSION } from '../engine/model.js';

// The engine looks at most this many hops away from the change. Preloading
// one more layer means every neighbour the engine asks about is cached.
const MAX_DEPTH = 4;

// Item types an analysis can start from.
export const ANALYSABLE = Object.freeze([T.CHANGE_REQUEST, T.REQUIREMENT, T.RISK_CONTROL]);

// Jira keys look like ABC-123. Checked before a key from the panel is used.
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-[0-9]+$/;

/** Live provider whose HTTP calls run as the current user. */
export function createLiveProvider(siteUrl) {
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
  });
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
    reference: item.reference,
    conditional: item.conditional,
    via: item.via,
    depth: item.depth,
    why: item.why,
  };
}

/**
 * Analyse the impact of changing `issueKey`.
 * Answers { supported: false, root } for item types that cannot start an
 * analysis, otherwise the analysis plus some load statistics.
 */
export async function analyzeIssue(issueKey, siteUrl) {
  if (!ISSUE_KEY.test(issueKey ?? '')) throw new Error(`"${issueKey}" is not a Jira work item key.`);
  const started = Date.now();
  const provider = createLiveProvider(siteOrigin(siteUrl));

  const loaded = await provider.preload(issueKey, MAX_DEPTH + 1);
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
    stats: { workItemsRead: loaded, ms: Date.now() - started },
  };
}
