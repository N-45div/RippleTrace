import { createHash } from 'node:crypto';
import { ACTIONS, RULESET_VERSION, NODE_TYPES } from './model.js';
import { labelOf } from './display.js';
import { rulesFor } from './rules.js';

const DEFAULT_MAX_DEPTH = 4;

/**
 * A graph provider answers two questions about the traceability graph:
 *   getNode(key)  -> { key, type, title, url?, owner? } or null
 *   getEdges(key) -> [{ kind, dir: 'out' | 'in', key }]
 * The engine never talks to Jira, Confluence or Teamwork Graph directly.
 */

/**
 * Compute the impact of changing `rootKey`.
 *
 * The result is deterministic: the same graph and root always give the same
 * items in the same order, and the same fingerprint.
 *
 * @param {string} rootKey   A Change Request (all items it changes) or a single
 *                           Requirement / Risk Control (a direct or what-if change).
 * @param {object} provider  See above.
 * @param {{ maxDepth?: number }} [options]
 */
export async function computeImpact(rootKey, provider, options = {}) {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const nodes = new NodeCache(provider);

  const root = await nodes.get(rootKey);
  if (!root) throw new Error(`Unknown item: ${rootKey}`);

  /** @type {Map<string, object>} best candidate per item key */
  const best = new Map();
  const expanded = new Set();
  const queue = [];

  if (root.type === NODE_TYPES.CHANGE_REQUEST) {
    queue.push({ key: root.key, depth: 0, action: 'CHANGED', conditional: false, via: null, path: [] });
  } else {
    const self = makeItem(root, {
      action: 'CHANGED', conditional: false, via: null, depth: 0, path: [], why: `${root.key} is being changed`,
    });
    best.set(root.key, self);
    queue.push({ key: root.key, depth: 0, action: 'CHANGED', conditional: false, via: null, path: [] });
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const expandKey = `${current.key}|${current.conditional}`;
    if (expanded.has(expandKey)) continue;
    expanded.add(expandKey);

    const at = await nodes.get(current.key);
    // Items reached through a node that only needs re-review are impacted only
    // if that node really changes: they are conditional on it.
    const childConditional = current.conditional || (current.action === 'REVIEW' && current.depth > 0);
    const childVia = current.conditional ? current.via : childConditional ? current.key : null;

    const edges = sortEdges(await provider.getEdges(current.key));
    for (const edge of edges) {
      if (edge.key === root.key) continue;
      const to = await nodes.get(edge.key);
      if (!to) continue;

      for (const rule of rulesFor(at.type, edge.kind, edge.dir, to.type)) {
        const depth = current.depth + 1;
        const step = { from: at.key, kind: edge.kind, dir: edge.dir, to: to.key };
        const path = [...current.path, step];
        const candidate = makeItem(to, {
          action: rule.action,
          conditional: childConditional,
          via: childVia,
          depth,
          path,
          why: rule.why.replaceAll('{at}', labelOf(at)).replaceAll('{to}', labelOf(to)),
        });
        keepStronger(best, candidate);

        if (rule.propagate && depth < maxDepth) {
          queue.push({ key: to.key, depth, action: rule.action, conditional: childConditional, via: childVia, path });
        }
      }
    }
  }

  const items = [...best.values()].sort(compareItems);
  const changed = items.filter((i) => i.action === 'CHANGED');
  const impacted = items.filter((i) => i.action !== 'CHANGED');

  return {
    ruleset: RULESET_VERSION,
    root: summarizeNode(root),
    changed,
    impacted,
    summary: summarize(impacted, changed),
    fingerprint: fingerprint(root.key, items),
  };
}

function makeItem(node, { action, conditional, via, depth, path, why }) {
  const meta = ACTIONS[action];
  return {
    ...summarizeNode(node),
    action,
    actionLabel: meta.label,
    taskVerb: meta.taskVerb,
    reference: meta.reference,
    conditional,
    via,
    depth,
    path,
    why: conditional ? `${why} (only if ${via} changes)` : why,
  };
}

function summarizeNode(node) {
  return {
    key: node.key,
    type: node.type,
    title: node.title ?? '',
    url: node.url ?? null,
    owner: node.owner ?? null,
    // Where the node came from when it is not Jira itself, e.g. 'teamwork-graph'
    // for pull requests. Kept out of the fingerprint on purpose.
    ...(node.source ? { source: node.source } : {}),
  };
}

// Strongest wins: a definite impact beats a conditional one, then the higher
// severity, then the shorter path, then the path that sorts first. The last
// rule only exists so ties never depend on traversal order.
function keepStronger(best, candidate) {
  const existing = best.get(candidate.key);
  if (!existing || isStronger(candidate, existing)) best.set(candidate.key, candidate);
}

function isStronger(a, b) {
  if (a.conditional !== b.conditional) return !a.conditional;
  const sa = ACTIONS[a.action].severity;
  const sb = ACTIONS[b.action].severity;
  if (sa !== sb) return sa > sb;
  if (a.depth !== b.depth) return a.depth < b.depth;
  return pathString(a.path) < pathString(b.path);
}

function compareItems(a, b) {
  const sa = ACTIONS[a.action].severity;
  const sb = ACTIONS[b.action].severity;
  if (sa !== sb) return sb - sa;
  if (a.conditional !== b.conditional) return a.conditional ? 1 : -1;
  if (a.depth !== b.depth) return a.depth - b.depth;
  return naturalCompare(a.key, b.key);
}

function sortEdges(edges) {
  return [...edges].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.dir.localeCompare(b.dir) || naturalCompare(a.key, b.key),
  );
}

export function naturalCompare(a, b) {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

function pathString(path) {
  return path.map((s) => `${s.from}>${s.kind}:${s.dir}>${s.to}`).join('|');
}

/**
 * Count only downstream work. A control being changed is safety-relevant
 * in its own right, even when no linked hazard requires a separate task.
 * The same rule applies after page owners are filled in by Teamwork Graph.
 */
export function summarize(impacted, changed) {
  const byAction = {};
  for (const id of Object.keys(ACTIONS)) byAction[id] = { definite: 0, conditional: 0 };
  const owners = new Map();
  for (const item of impacted) {
    byAction[item.action][item.conditional ? 'conditional' : 'definite'] += 1;
    if (item.owner) {
      const id = item.owner.accountId ?? item.owner.displayName;
      const entry = owners.get(id) ?? { ...item.owner, items: 0 };
      entry.items += 1;
      owners.set(id, entry);
    }
  }
  return {
    total: impacted.length,
    definite: impacted.filter((i) => !i.conditional).length,
    conditional: impacted.filter((i) => i.conditional).length,
    byAction,
    safetyRelevant: byAction.SAFETY.definite > 0 || changed.some((item) => item.type === NODE_TYPES.RISK_CONTROL),
    owners: [...owners.values()].sort((a, b) => b.items - a.items || naturalCompare(a.displayName ?? a.accountId, b.displayName ?? b.accountId)),
  };
}

/** Hash the decisions and typed paths in a stable order. Exclude summary
 * flags, titles, ownership and other display details so refreshing those
 * fields does not invalidate an approval on an unchanged graph.
 */
function fingerprint(rootKey, items) {
  const canonical = [...items]
    .sort((a, b) => naturalCompare(a.key, b.key))
    .map((i) => [i.key, i.action, i.conditional, i.via, i.path.map((s) => `${s.from}>${s.kind}:${s.dir}>${s.to}`)]);
  const json = JSON.stringify({ ruleset: RULESET_VERSION, root: rootKey, items: canonical });
  return createHash('sha256').update(json).digest('hex');
}

class NodeCache {
  constructor(provider) {
    this.provider = provider;
    this.cache = new Map();
  }

  async get(key) {
    if (!this.cache.has(key)) this.cache.set(key, await this.provider.getNode(key));
    return this.cache.get(key);
  }
}
