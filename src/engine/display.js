import { EDGE_LABELS, NODE_TYPES as T, NODE_TYPE_LABELS } from './model.js';

// Only the renderer needs these labels. Keep the internal graph identifiers
// in path and fingerprint so changing a page title never invalidates a plan.
export function labelOf(node) {
  if (node.type === T.DESIGN_PAGE) return node.title ? `page "${node.title}"` : 'a design page';
  if (node.type === T.PULL_REQUEST && node.key.startsWith('pr:')) return node.title || 'a pull request';
  return node.key;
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
