// A graph provider backed by plain arrays. Used by the tests, by what-if runs
// on a snapshot, and as the reference for what the Jira provider must return.

export function createMemoryProvider({ nodes, edges }) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const adjacency = new Map();

  const add = (key, entry) => {
    if (!adjacency.has(key)) adjacency.set(key, []);
    adjacency.get(key).push(entry);
  };

  for (const e of edges) {
    if (!byKey.has(e.from)) throw new Error(`Edge from unknown item ${e.from}`);
    if (!byKey.has(e.to)) throw new Error(`Edge to unknown item ${e.to}`);
    add(e.from, { kind: e.kind, dir: 'out', key: e.to });
    add(e.to, { kind: e.kind, dir: 'in', key: e.from });
  }

  return {
    async getNode(key) {
      return byKey.get(key) ?? null;
    },
    async getEdges(key) {
      return adjacency.get(key) ?? [];
    },
    async listNodes() {
      return [...byKey.values()];
    },
  };
}
