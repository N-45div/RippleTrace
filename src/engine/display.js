import { EDGE_LABELS, NODE_TYPES as T, NODE_TYPE_LABELS } from './model.js';

/** Use readable titles for pages and Graph pull requests in every view.
 * Keep internal identifiers in the path and fingerprint so changing a
 * title never invalidates an otherwise unchanged plan.
 */
export function labelOf(node) {
  if (node.type === T.DESIGN_PAGE) return node.title ? `page "${node.title}"` : 'a design page';
  if (node.type === T.PULL_REQUEST && node.key.startsWith('pr:')) return node.title || 'a pull request';
  return node.key;
}

/** Format the small counts shared by UI Kit and the Confluence record. */
export function countLabel(count, singular, plural = singular + 's') {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Graph counts are for the queries issued during analysis. The table can
 * also contain pull requests that Jira supplied through remote links.
 */
export function graphSummary(graph) {
  if (!graph?.queries) return null;
  const failed = graph.failed ? `, ${graph.failed} incomplete or failed` : '';
  const queries = countLabel(graph.queries, 'query', 'queries');
  return `Teamwork Graph found ${countLabel(graph.pullRequests, 'pull request')} and ${countLabel(graph.pageOwners, 'page owner')} ` +
    `(${queries}${failed}). These counts exclude Jira remote links.`;
}

/** Use the same footer in the issue panel and what-if view. */
export function provenance({ fingerprint, ruleset, stats }) {
  const base = `Fingerprint ${fingerprint.slice(0, 12)} · ${ruleset} · ${countLabel(stats.workItemsRead, 'work item')} read in ${stats.ms} ms`;
  const graph = graphSummary(stats.teamworkGraph);
  return graph ? `${base} · ${graph}` : base;
}

/** Each step has a full explanation for Rovo, Confluence and tooltips.
 * The panel can draw a compact chain of linked names without parsing prose
 * or exposing internal page and pull request identifiers.
 */
export function displayItems({ root, changed, impacted }) {
  const nodes = new Map([root, ...changed, ...impacted].map((item) => [item.key, item]));
  const display = ({ path, ...item }) => ({
    ...item,
    typeLabel: NODE_TYPE_LABELS[item.type],
    source: item.source ?? 'jira',
    trail: path.map(({ from, kind, dir, to }) =>
      `${labelOf(nodes.get(from))} ${EDGE_LABELS[kind][dir]} ${labelOf(nodes.get(to))}`
    ),
    trailLabels: path.map(({ to }) => labelOf(nodes.get(to))),
    trailUrls: path.map(({ to }) => nodes.get(to).url),
  });
  return { changed: changed.map(display), impacted: impacted.map(display) };
}
