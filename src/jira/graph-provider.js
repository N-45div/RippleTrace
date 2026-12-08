// A graph provider backed by live Jira data (see engine/impact.js for the
// provider contract: getNode(key) and getEdges(key)).
//
// Where each part of the graph comes from:
//   - work items and their types   -> Jira work items (issue type names, see schema.js)
//   - links between work items     -> Jira issue links of our link types
//   - design pages, pull requests  -> remote links on requirements
//
// Loading strategy: the engine asks about one item at a time, but calling Jira
// once per item would be slow. `preload` walks the graph breadth-first and
// fetches each whole layer in one bulk call, so a typical analysis needs about
// five Jira calls plus one remote-link call per requirement. Anything not
// preloaded is still fetched lazily on demand.
//
// The actual HTTP calls are injected (`fetchIssues`, `fetchRemoteLinks`), which
// keeps this file free of Forge APIs and lets the tests run it against a fake.
import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';
import { NODE_TYPE_BY_ISSUE_TYPE, EDGE_KIND_BY_LINK_TYPE, REMOTE_LINK_KINDS } from './schema.js';

// Fields the provider needs on every work item.
export const ISSUE_FIELDS = Object.freeze(['summary', 'issuetype', 'assignee', 'status', 'issuelinks']);

// Bulk fetch accepts up to 100 items per call.
const BATCH = 100;

// Calls in flight at once when reading remote links.
const CONCURRENCY = 5;

/**
 * Turn one remote link into a graph node, or null if it is not one we model.
 * Recognises our own links (globalId "rippletrace:page:<id>" / "rippletrace:pr:<key>")
 * and native Confluence page links (application type com.atlassian.confluence).
 */
export function remoteNodeOf(link) {
  const globalId = link.globalId ?? '';
  const object = link.object ?? {};
  const pagePrefix = REMOTE_LINK_KINDS[E.DOCUMENTS].globalIdPrefix;
  const prPrefix = REMOTE_LINK_KINDS[E.CODES].globalIdPrefix;

  if (globalId.startsWith(pagePrefix)) {
    return { kind: E.DOCUMENTS, node: { key: `page:${globalId.slice(pagePrefix.length)}`, type: T.DESIGN_PAGE, title: object.title ?? '', url: object.url ?? null, owner: null } };
  }
  if (globalId.startsWith(prPrefix)) {
    return { kind: E.CODES, node: { key: globalId.slice(prPrefix.length), type: T.PULL_REQUEST, title: object.title ?? '', url: object.url ?? null, owner: null } };
  }
  if (link.application?.type === 'com.atlassian.confluence') {
    const pageId = /pageId=(\d+)/.exec(globalId)?.[1];
    if (pageId) {
      return { kind: E.DOCUMENTS, node: { key: `page:${pageId}`, type: T.DESIGN_PAGE, title: object.title ?? '', url: object.url ?? null, owner: null } };
    }
  }
  return null;
}

/**
 * @param {object} deps
 * @param {(keys: string[]) => Promise<object[]>} deps.fetchIssues
 *        Work items for up to 100 keys, with ISSUE_FIELDS. Missing or hidden
 *        items are simply absent from the answer.
 * @param {(key: string) => Promise<object[]>} deps.fetchRemoteLinks
 *        Remote links of one work item.
 * @param {string} [deps.siteUrl]  Site origin, for building browse links.
 */
export function createJiraGraphProvider({ fetchIssues, fetchRemoteLinks, siteUrl = '' }) {
  // key -> { node, edges } for work items, or null when Jira did not return it.
  const issues = new Map();
  // key -> { node, edges } for pages and pull requests found via remote links.
  const remotes = new Map();

  const toEntry = (issue) => {
    const f = issue.fields ?? {};
    const node = {
      key: issue.key,
      type: NODE_TYPE_BY_ISSUE_TYPE[f.issuetype?.name] ?? null,
      title: f.summary ?? '',
      url: siteUrl ? `${siteUrl}/browse/${issue.key}` : null,
      owner: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName } : null,
      status: f.status?.name ?? null,
    };
    // An entry with outwardIssue reads "this item <outward> that item", so
    // this item is the canonical "from" side; inwardIssue is the reverse.
    const edges = [];
    for (const link of f.issuelinks ?? []) {
      const kind = EDGE_KIND_BY_LINK_TYPE[link.type?.name];
      if (!kind) continue;
      if (link.outwardIssue?.key) edges.push({ kind, dir: 'out', key: link.outwardIssue.key });
      if (link.inwardIssue?.key) edges.push({ kind, dir: 'in', key: link.inwardIssue.key });
    }
    return { node, edges };
  };

  // Attach design pages and pull requests to a requirement. In the canonical
  // direction the page or PR is the "from" side, so the requirement sees 'in'.
  const addRemoteLinks = async (entry) => {
    const links = await fetchRemoteLinks(entry.node.key);
    for (const link of links ?? []) {
      const found = remoteNodeOf(link);
      if (!found) continue;
      const remote = remotes.get(found.node.key) ?? { node: found.node, edges: [] };
      remote.edges.push({ kind: found.kind, dir: 'out', key: entry.node.key });
      remotes.set(found.node.key, remote);
      entry.edges.push({ kind: found.kind, dir: 'in', key: found.node.key });
    }
  };

  /** Fetch every not-yet-loaded work item among `keys`, in bulk. */
  const load = async (keys) => {
    const missing = [...new Set(keys)].filter((k) => !issues.has(k) && !remotes.has(k));
    const fresh = [];
    for (let i = 0; i < missing.length; i += BATCH) {
      const chunk = missing.slice(i, i + BATCH);
      const found = await fetchIssues(chunk);
      for (const issue of found ?? []) {
        const entry = toEntry(issue);
        issues.set(issue.key, entry);
        fresh.push(entry);
      }
      for (const key of chunk) if (!issues.has(key)) issues.set(key, null);
    }
    // Only requirements carry design-page and pull-request links.
    const requirements = fresh.filter((e) => e.node.type === T.REQUIREMENT);
    for (let i = 0; i < requirements.length; i += CONCURRENCY) {
      await Promise.all(requirements.slice(i, i + CONCURRENCY).map(addRemoteLinks));
    }
  };

  return {
    /**
     * Add work items that were already fetched (e.g. by a project search),
     * with ISSUE_FIELDS. Remote links are not read: project-wide checks such
     * as the gap finder only need Jira issue links.
     */
    ingest(fetched) {
      for (const issue of fetched ?? []) {
        if (!issues.get(issue.key)) issues.set(issue.key, toEntry(issue));
      }
    },

    /** Every loaded work item that has a Ripple Trace type (for the gap finder). */
    async listNodes() {
      return [...issues.values()].filter((e) => e?.node.type).map((e) => e.node);
    },

    /**
     * Load everything within `depth` hops of `rootKey`, one bulk call per layer.
     * Answers the number of work items loaded.
     */
    async preload(rootKey, depth) {
      let layer = [rootKey];
      for (let hop = 0; hop <= depth && layer.length; hop += 1) {
        await load(layer);
        const next = new Set();
        for (const key of layer) {
          for (const edge of issues.get(key)?.edges ?? []) {
            if (!issues.has(edge.key) && !remotes.has(edge.key)) next.add(edge.key);
          }
        }
        layer = [...next];
      }
      return [...issues.values()].filter(Boolean).length;
    },

    async getNode(key) {
      if (remotes.has(key)) return remotes.get(key).node;
      await load([key]);
      return issues.get(key)?.node ?? null;
    },

    async getEdges(key) {
      if (remotes.has(key)) return remotes.get(key).edges;
      await load([key]);
      return issues.get(key)?.edges ?? [];
    },
  };
}
