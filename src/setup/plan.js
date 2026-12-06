// Pure planning functions for the demo setup.
//
// Setup is split into "plan" (decide what is missing, here) and "apply" (call
// the REST APIs, in steps.js). Planning never talks to the network, so it is
// unit tested, and every step can be re-run safely: anything that already
// exists is left alone.
import { ISSUE_TYPES, LINK_TYPES, DEMO_LABEL } from '../jira/schema.js';

// Demo work items are titled "SRS-1: Maximum single bolus ...". The prefix is
// how setup recognises an item it created on an earlier run.
const DEMO_KEY_PREFIX = /^([A-Z]+-[0-9]+(?:\.[0-9]+)?): /;

/** "SRS-1: Maximum single bolus" -> "SRS-1"; anything else -> null. */
export function demoKeyOf(summary) {
  const match = DEMO_KEY_PREFIX.exec(summary ?? '');
  return match ? match[1] : null;
}

/** Summary for a demo node, e.g. "SRS-1: Maximum single bolus shall not exceed 25 U". */
export const summaryFor = (node) => `${node.key}: ${node.title}`;

/**
 * Which Ripple Trace work types are missing from the site?
 * `existing` is GET /rest/api/3/issuetype. Team-managed (project-scoped) types
 * carry a `scope` and cannot be shared, so only global types count.
 * Answers { ids: {nodeType: id}, missing: [nodeType] }.
 */
export function planIssueTypes(existing) {
  const globalByName = new Map(existing.filter((t) => !t.scope).map((t) => [t.name.toLowerCase(), t.id]));
  const ids = {};
  const missing = [];
  for (const [nodeType, def] of Object.entries(ISSUE_TYPES)) {
    const id = globalByName.get(def.name.toLowerCase());
    if (id) ids[nodeType] = id;
    else missing.push(nodeType);
  }
  return { ids, missing };
}

/**
 * Which link types are missing, and do any same-named ones mean something else?
 * `existing` is the `issueLinkTypes` array of GET /rest/api/3/issueLinkType.
 * A conflict (same name, different phrases) is reported, never overwritten:
 * it may belong to another tool on the customer's site.
 */
export function planLinkTypes(existing) {
  const byName = new Map(existing.map((t) => [t.name.toLowerCase(), t]));
  const missing = [];
  const conflicts = [];
  for (const [kind, def] of Object.entries(LINK_TYPES)) {
    const found = byName.get(def.name.toLowerCase());
    if (!found) missing.push(kind);
    else if (found.outward !== def.outward || found.inward !== def.inward) {
      conflicts.push(`${def.name} exists as "${found.outward}" / "${found.inward}"`);
    }
  }
  return { missing, conflicts };
}

/**
 * Map demo keys to existing Jira issues. Only issues carrying the demo label
 * count, so a hand-made item with a similar title is never adopted by mistake.
 * `issues` are search results with fields summary and labels.
 */
export function indexDemoIssues(issues) {
  const byDemoKey = new Map();
  for (const issue of issues) {
    if (!issue.fields?.labels?.includes(DEMO_LABEL)) continue;
    const demoKey = demoKeyOf(issue.fields.summary);
    if (demoKey && !byDemoKey.has(demoKey)) byDemoKey.set(demoKey, issue);
  }
  return byDemoKey;
}

/** Nodes that should be Jira work items and do not exist yet, in demo order. */
export function planItems(nodes, byDemoKey) {
  return nodes.filter((node) => ISSUE_TYPES[node.type] && !byDemoKey.has(node.key));
}

/** Atlassian Document Format for a demo item's description. */
export function descriptionFor(node) {
  const paragraphs = [];
  if (node.description) paragraphs.push(node.description);
  if (node.owner) paragraphs.push(`Demo owner: ${node.owner.displayName} (${node.owner.role}).`);
  paragraphs.push('Fictional demo data created by Ripple Trace. Not a real medical device.');
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  };
}

/** The `fields` object for creating one demo work item. */
export function issueFieldsFor(node, projectId, issueTypeIds) {
  return {
    project: { id: String(projectId) },
    issuetype: { id: String(issueTypeIds[node.type]) },
    summary: summaryFor(node),
    labels: [DEMO_LABEL],
    description: descriptionFor(node),
  };
}

/**
 * Existing links as a Set of "kind|fromJiraKey|toJiraKey", in canonical
 * direction. Reads the `issuelinks` field of each issue: an entry with
 * `outwardIssue` means "this issue <outward phrase> that issue".
 * `kindByLinkTypeName` maps Jira link type names to edge kinds.
 */
export function existingLinkSet(issues, kindByLinkTypeName) {
  const set = new Set();
  for (const issue of issues) {
    for (const link of issue.fields?.issuelinks ?? []) {
      const kind = kindByLinkTypeName[link.type?.name];
      if (!kind) continue;
      if (link.outwardIssue) set.add(`${kind}|${issue.key}|${link.outwardIssue.key}`);
      if (link.inwardIssue) set.add(`${kind}|${link.inwardIssue.key}|${issue.key}`);
    }
  }
  return set;
}

/**
 * Jira links still to create: edges whose kind is a Jira link type, whose two
 * ends exist as work items, and that are not linked yet.
 * Answers [{ kind, from, to }] using Jira keys, in demo order.
 */
export function planLinks(edges, jiraKeyByDemoKey, existing) {
  const todo = [];
  for (const edge of edges) {
    if (!LINK_TYPES[edge.kind]) continue;
    const from = jiraKeyByDemoKey.get(edge.from);
    const to = jiraKeyByDemoKey.get(edge.to);
    if (!from || !to) continue;
    if (existing.has(`${edge.kind}|${from}|${to}`)) continue;
    todo.push({ kind: edge.kind, from, to });
  }
  return todo;
}

/** Escape text for Confluence storage format (XHTML). */
export function xmlEscape(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Confluence storage-format body for a demo design page: what it documents,
 * with links back to the Jira work items.
 * `documented` is [{ demoKey, title, jiraKey }].
 */
export function designPageBody(node, documented, siteUrl) {
  const items = documented
    .map(({ demoKey, title, jiraKey }) => {
      const label = `${xmlEscape(demoKey)}: ${xmlEscape(title)}`;
      return jiraKey && siteUrl
        ? `<li><a href="${xmlEscape(`${siteUrl}/browse/${jiraKey}`)}">${xmlEscape(jiraKey)}</a> ${label}</li>`
        : `<li>${label}</li>`;
    })
    .join('');
  const owner = node.owner ? `<p>Owner: ${xmlEscape(node.owner.displayName)} (${xmlEscape(node.owner.role)})</p>` : '';
  return [
    '<p><em>Fictional demo data created by Ripple Trace. Not a real medical device.</em></p>',
    owner,
    '<h2>Requirements documented here</h2>',
    `<ul>${items}</ul>`,
    '<h2>Design</h2>',
    `<p>Design notes for ${xmlEscape(node.title)}.</p>`,
  ].join('');
}
