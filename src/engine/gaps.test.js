import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findGaps, suspectTests, GAP_TYPES } from './gaps.js';
import { createMemoryProvider } from './memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';

test('the demo graph has exactly its two deliberate gaps', async () => {
  const gaps = await findGaps(createMemoryProvider(DEMO_GRAPH));
  assert.deepEqual(
    gaps.map((g) => `${g.key}:${g.gap}`),
    ['RC-5:UNVERIFIED_RISK_CONTROL', 'SRS-8:UNVERIFIED_REQUIREMENT'],
  );
});

test('a hazard without a risk control is reported', async () => {
  const provider = createMemoryProvider({
    nodes: [...DEMO_GRAPH.nodes, { key: 'HAZ-9', type: 'hazard', title: 'Battery overheats' }],
    edges: DEMO_GRAPH.edges,
  });
  const gaps = await findGaps(provider);
  assert.ok(gaps.some((g) => g.key === 'HAZ-9' && g.gap === 'UNMITIGATED_HAZARD'));
});

test('an orphan test is reported', async () => {
  const provider = createMemoryProvider({
    nodes: [...DEMO_GRAPH.nodes, { key: 'TC-99', type: 'testCase', title: 'Old smoke test' }],
    edges: DEMO_GRAPH.edges,
  });
  const gaps = await findGaps(provider);
  assert.ok(gaps.some((g) => g.key === 'TC-99' && g.gap === 'ORPHAN_TEST'));
});

test('a control with no links or title has two independent gaps', async () => {
  const gaps = await findGaps(createMemoryProvider({ nodes: [{ key: 'RC-1', type: 'riskControl' }], edges: [] }));
  assert.deepEqual(gaps.map((gap) => gap.gap), ['UNVERIFIED_RISK_CONTROL', 'UNIMPLEMENTED_RISK_CONTROL']);
  assert.equal(gaps[0].title, '');
});

test('parent requirements are covered through their children', async () => {
  const gaps = await findGaps(createMemoryProvider(DEMO_GRAPH));
  assert.ok(!gaps.some((g) => g.key.startsWith('SYS-')));
});

test('suspect status follows all active plans without changing coverage or missing links', async () => {
  const keys = (tests) => tests.map((test) => test.key);
  const nodes = DEMO_GRAPH.nodes;
  const tasks = ['TC-1', 'TC-1', 'TC-2'].map((itemKey, i) => ({ key: `AA-${i}`, itemKey }));
  const labelled = new Set(['TC-1', 'TC-3', 'RC-1']);
  const statuses = new Map([['AA-0', { done: true }], ['AA-1', { done: false }]]);
  const result = suspectTests(nodes, labelled, tasks, statuses);
  assert.deepEqual(keys(result), ['TC-1', 'TC-2', 'TC-3']);
  assert.equal(result[0].outstanding, 1);
  assert.equal(result[2].labelOnly, true);
  statuses.set('AA-1', { done: true });
  assert.deepEqual(keys(suspectTests(nodes, labelled, tasks, statuses)), ['TC-2', 'TC-3']);
  assert.equal(Object.keys(GAP_TYPES).length, 5);
  assert.equal((await findGaps(createMemoryProvider(DEMO_GRAPH))).length, 2);
});
