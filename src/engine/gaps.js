import { NODE_TYPES as T, EDGE_KINDS as E } from './model.js';
import { naturalCompare } from './impact.js';

// Traceability gaps: links that should exist but do not. These are the things
// an auditor finds first, so the app finds them before the auditor does.
export const GAP_TYPES = Object.freeze({
  UNVERIFIED_REQUIREMENT: {
    id: 'UNVERIFIED_REQUIREMENT',
    label: 'Requirement has no verifying test',
    severity: 2,
  },
  UNVERIFIED_RISK_CONTROL: {
    id: 'UNVERIFIED_RISK_CONTROL',
    label: 'Risk control effectiveness is not verified by any test',
    severity: 3,
  },
  UNIMPLEMENTED_RISK_CONTROL: {
    id: 'UNIMPLEMENTED_RISK_CONTROL',
    label: 'Risk control is not implemented by any requirement',
    severity: 3,
  },
  UNMITIGATED_HAZARD: {
    id: 'UNMITIGATED_HAZARD',
    label: 'Hazard has no risk control',
    severity: 3,
  },
  ORPHAN_TEST: {
    id: 'ORPHAN_TEST',
    label: 'Test case does not verify anything',
    severity: 1,
  },
});

/**
 * Find every traceability gap in the graph.
 * @param {{ listNodes(): Promise<object[]>, getEdges(key: string): Promise<object[]> }} provider
 */
export async function findGaps(provider) {
  const nodes = await provider.listNodes();
  const gaps = [];

  for (const node of nodes) {
    const edges = await provider.getEdges(node.key);
    const has = (kind, dir) => edges.some((e) => e.kind === kind && e.dir === dir);

    switch (node.type) {
      case T.REQUIREMENT: {
        // Only leaf requirements need a direct test. A parent requirement is
        // covered through the requirements refined from it.
        const isLeaf = !has(E.DERIVES, 'in');
        if (isLeaf && !has(E.VERIFIES, 'in')) gaps.push(gap('UNVERIFIED_REQUIREMENT', node));
        break;
      }
      case T.RISK_CONTROL:
        if (!has(E.VERIFIES, 'in')) gaps.push(gap('UNVERIFIED_RISK_CONTROL', node));
        if (!has(E.IMPLEMENTS, 'in')) gaps.push(gap('UNIMPLEMENTED_RISK_CONTROL', node));
        break;
      case T.HAZARD:
        if (!has(E.MITIGATES, 'in')) gaps.push(gap('UNMITIGATED_HAZARD', node));
        break;
      case T.TEST_CASE:
        if (!has(E.VERIFIES, 'out')) gaps.push(gap('ORPHAN_TEST', node));
        break;
      default:
        break;
    }
  }

  return gaps.sort(
    (a, b) => GAP_TYPES[b.gap].severity - GAP_TYPES[a.gap].severity || naturalCompare(a.key, b.key),
  );
}

function gap(id, node) {
  return {
    gap: id,
    label: GAP_TYPES[id].label,
    key: node.key,
    type: node.type,
    title: node.title ?? '',
    url: node.url ?? null,
  };
}

/** Suspect is a verification status, never a missing link. Use the latest
 * plan on every visible root in the space, since two changes can require
 * different tasks for the same test. A label is only a fallback when no
 * plan is visible. Missing status is never evidence that a task was done.
 */
export function suspectTests(nodes, labelled, tasks, statuses) {
  const byTest = new Map();
  for (const task of tasks) {
    if (!byTest.has(task.itemKey)) byTest.set(task.itemKey, []);
    byTest.get(task.itemKey).push(task.key);
  }
  const result = [];
  for (const node of nodes) {
    if (node.type !== T.TEST_CASE) continue;
    const keys = byTest.get(node.key) ?? [];
    const open = keys.filter((key) => !statuses.get(key)?.done);
    if (open.length || (!keys.length && labelled.has(node.key))) {
      result.push({ key: node.key, title: node.title, url: node.url, outstanding: open.length, labelOnly: !keys.length });
    }
  }
  return result;
}
