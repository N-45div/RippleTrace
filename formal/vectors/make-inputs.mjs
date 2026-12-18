// Run with Node and redirect stdout to inputs.json. This file only builds inputs.
// Edges are [source index, kind, target index]. A plan is a list of
// [item index, task status] pairs. A null status means the task cannot be read.
import { DEMO_GRAPH } from '../../src/demo/insulin-pump.js';
import { EDGE_KINDS as E, NODE_TYPES as T } from '../../src/engine/model.js';

const types = Object.values(T);
const kinds = Object.values(E);
const roots = new Set([T.CHANGE_REQUEST, T.REQUIREMENT, T.RISK_CONTROL]);
const rules = [];
const graphs = [];

for (const atType of types) {
  for (const kind of kinds) {
    for (const dir of ['out', 'in']) {
      for (const toType of types) {
        rules.push({ id: 'rule-' + rules.length, atType, kind, dir, toType });
      }
    }
  }
}

function graph(id, nodes, edges, { root = 0, maxDepth = 4, gates = [] } = {}) {
  graphs.push({ id, nodes, edges, root, maxDepth, gates });
}

function nodesOf(...types) {
  return types.map((type, i) => ({ key: 'N-' + i, type }));
}

// Preserve the demo's keys and use the same nodes and edges for all its roots.
const demoNodes = DEMO_GRAPH.nodes.map(({ key, type, source }) => ({ key, type, source }));
const index = new Map(demoNodes.map(({ key }, i) => [key, i]));
const demoEdges = DEMO_GRAPH.edges.map(({ from, kind, to }) => [index.get(from), kind, index.get(to)]);
for (const [root, node] of demoNodes.entries()) {
  if (roots.has(node.type)) graph('demo-' + node.key, demoNodes, demoEdges, { root });
}

const R = T.REQUIREMENT;
const RC = T.RISK_CONTROL;
const CR = T.CHANGE_REQUEST;
const TC = T.TEST_CASE;
const cycleNodes = nodesOf(R, R, R, R, TC);
const cycle = [
  [1, E.DERIVES, 0], [2, E.DERIVES, 1], [3, E.DERIVES, 2],
  [1, E.DERIVES, 3], [4, E.VERIFIES, 3],
];
graph('cycle', cycleNodes, cycle);
graph('duplicate-edges', cycleNodes, [...cycle, ...cycle]);
graph('reversed-list', cycleNodes, [...cycle].reverse());
graph('self-loop', nodesOf(R, R, TC), [
  [0, E.DERIVES, 0], [1, E.DERIVES, 0], [1, E.DERIVES, 1], [2, E.VERIFIES, 1],
]);
graph('direct-and-indirect-control', nodesOf(CR, R, RC, T.HAZARD), [
  [0, E.CHANGES, 1], [1, E.IMPLEMENTS, 2], [0, E.CHANGES, 2], [2, E.MITIGATES, 3],
]);

// The last test is five hops away. Only the depth option changes.
const chain = [
  [1, E.DERIVES, 0], [2, E.DERIVES, 1], [3, E.DERIVES, 2],
  [4, E.DERIVES, 3], [5, E.VERIFIES, 4],
];
for (const maxDepth of [0, 1, 4, 5]) {
  graph('limit-' + maxDepth, nodesOf(R, R, R, R, R, TC), chain, { maxDepth });
}
graph('conditional-and-definite', nodesOf(R, R, RC, TC), [
  [1, E.DERIVES, 0], [0, E.IMPLEMENTS, 2], [3, E.VERIFIES, 1], [3, E.VERIFIES, 2],
]);
graph('isolated-requirement', nodesOf(R), []);
graph('isolated-request', nodesOf(CR), []);
graph('parent-does-not-propagate', nodesOf(R, R, TC), [
  [0, E.DERIVES, 1], [2, E.VERIFIES, 1],
]);

const gateNodes = nodesOf(R, TC, T.DESIGN_PAGE, TC);
const approvalEdges = [[1, E.VERIFIES, 0], [2, E.DOCUMENTS, 0]];
const approved = [[1, 'done'], [2, 'done']];
graph('plan-status', gateNodes, approvalEdges, { gates: [
  { id: 'no-plan', plan: null },
  { id: 'empty-plan', plan: [] },
  { id: 'full-coverage', plan: approved },
  { id: 'open', plan: [[1, 'open'], [2, 'done']] },
  { id: 'missing', plan: [[1, 'done'], [2, null]] },
  { id: 'extra-done', plan: [...approved, [3, 'done']] },
  { id: 'extra-open', plan: [...approved, [3, 'open']] },
] });
graph('new-test-link', gateNodes, [...approvalEdges, [3, E.VERIFIES, 0]], {
  gates: [{ id: 'drift', plan: approved }],
});

const pullRequests = nodesOf(R, T.PULL_REQUEST, T.PULL_REQUEST);
pullRequests[1].source = 'teamwork-graph';
graph('pull-requests', pullRequests, [[1, E.CODES, 0], [2, E.CODES, 0]], { gates: [
  { id: 'teamwork-unplanned', plan: [[2, 'done']] },
  { id: 'teamwork-planned-open', plan: [[2, 'done'], [1, 'open']] },
  { id: 'ordinary-pr-unplanned', plan: [[1, 'done']] },
] });
graph('conditional-test', nodesOf(R, R, TC), [[1, E.DERIVES, 0], [2, E.VERIFIES, 1]], {
  gates: [{ id: 'conditional-unplanned', plan: [[1, 'done']] }],
});

// xorshift32 keeps the same sequence on every run, including across Node versions.
let seed = 0x7a2c93e5;
function random(limit) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % limit;
}
const pick = (values) => values[random(values.length)];

// Draw mostly from the usual endpoints of links, along with unrelated links.
// This describes the graph data, without choosing actions or traversing it.
const links = [
  [CR, E.CHANGES, R], [CR, E.CHANGES, RC], [R, E.DERIVES, R],
  [R, E.IMPLEMENTS, RC], [RC, E.MITIGATES, T.HAZARD],
  [TC, E.VERIFIES, R], [TC, E.VERIFIES, RC],
  [T.DESIGN_PAGE, E.DOCUMENTS, R], [T.PULL_REQUEST, E.CODES, R],
];

function randomEdges(nodes, root) {
  const edges = [];
  const indexes = (type) => nodes.flatMap((node, i) => node.type === type ? [i] : []);
  const density = 20 + random(51);
  for (const [from, kind, to] of links) {
    for (const src of indexes(from)) {
      for (const dst of indexes(to)) {
        if (src !== dst && random(100) < density) edges.push([src, kind, dst]);
      }
    }
  }

  // Some cycles are reachable even when the root is a change request.
  if (random(2)) {
    edges.push([0, E.DERIVES, 1], [1, E.DERIVES, 0]);
  }
  if (nodes[root].type === CR) edges.push([root, E.CHANGES, pick(indexes(R))]);
  for (let i = 0; i < Math.ceil(nodes.length / 4); i++) {
    edges.push([random(nodes.length), pick(kinds), random(nodes.length)]);
  }
  return edges;
}

function randomPlan(nodes) {
  // Sample possible tasks independently of what either engine reports.
  const plan = nodes.map((_, i) => [i, 'done']);
  switch (random(5)) {
    case 0: return plan.filter(() => random(2));
    case 1: pick(plan)[1] = 'open'; break;
    case 2: pick(plan)[1] = null; break;
  }
  return plan;
}

for (let i = 0; i < 240; i++) {
  const id = 'random-' + i;
  const size = 4 + random(9);
  const nodeTypes = [R, R, RC, pick([R, TC, CR, CR])];
  while (nodeTypes.length < size) nodeTypes.push(pick([...types, R, TC]));
  const nodes = nodesOf(...nodeTypes);
  for (const node of nodes) {
    if (node.type === T.PULL_REQUEST && random(2)) node.source = 'teamwork-graph';
  }
  const root = pick(nodeTypes.flatMap((type, j) => roots.has(type) ? [j] : []));
  const edges = randomEdges(nodes, root);
  const maxDepth = pick([1, 2, 3, 4, 4, 4, 5]);
  const gates = i < 100 ? [{ id: id + '-gate', plan: randomPlan(nodes) }] : [];
  graph(id, nodes, edges, { root, maxDepth, gates });
}

// Each line is one rule combination or one graph with its gate cases.
const lines = (cases) => cases.map((c) => JSON.stringify(c)).join(',\n');
process.stdout.write('{"rules":[\n' + lines(rules) + '\n],"graphs":[\n' + lines(graphs) + '\n]}\n');
