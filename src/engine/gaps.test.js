import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findGaps } from './gaps.js';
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

test('parent requirements are covered through their children', async () => {
  const gaps = await findGaps(createMemoryProvider(DEMO_GRAPH));
  assert.ok(!gaps.some((g) => g.key.startsWith('SYS-')));
});
