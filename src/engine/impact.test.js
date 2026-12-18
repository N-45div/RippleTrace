import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeImpact } from './impact.js';
import { createMemoryProvider } from './memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';
import { actionById } from './model.js';

const demo = () => createMemoryProvider(DEMO_GRAPH);
const byKey = (result) => Object.fromEntries(result.impacted.map((i) => [i.key, i]));

test('CR-1 (raise bolus limit) ripples to exactly the expected items', async () => {
  const result = await computeImpact('CR-1', demo());

  assert.deepEqual(result.changed.map((i) => i.key), ['SRS-1']);

  const items = byKey(result);
  const expected = {
    'RC-1': ['SAFETY', false],
    'HAZ-1': ['SAFETY', false],
    'TC-1': ['REVERIFY', false],
    'TC-2': ['REVERIFY', false],
    'TC-9': ['REVERIFY', false],
    'PR-182': ['CODE_REVIEW', false],
    'SYS-1': ['REVIEW', false],
    'SRS-2': ['REVIEW', false],
    'SRS-10': ['REVIEW', false],
    'SDD-4.2': ['REVIEW', false],
    'TC-11': ['REVERIFY', true],
    'PR-190': ['CODE_REVIEW', true],
    'UI-3': ['REVIEW', true],
  };
  assert.deepEqual(
    Object.fromEntries(Object.entries(items).map(([k, i]) => [k, [i.action, i.conditional]])),
    expected,
  );
});

test('items outside the ripple stay out', async () => {
  const items = byKey(await computeImpact('CR-1', demo()));
  // Same parent requirement and same design doc, but a different risk control.
  for (const key of ['SRS-3', 'TC-3', 'RC-2', 'RC-5', 'SRS-4', 'TC-4', 'SRS-5']) {
    assert.equal(items[key], undefined, `${key} should not be impacted`);
  }
});

test('a change that touches a risk control is safety-relevant', async () => {
  const result = await computeImpact('CR-1', demo());
  assert.equal(result.summary.safetyRelevant, true);
  assert.equal(result.summary.total, 13);
  assert.equal(result.summary.definite, 10);
  assert.equal(result.summary.conditional, 3);
});

// These fingerprints and decisions predate the warning fix. A directly
// changed control has no SAFETY action of its own, even in a what-if run.
const isolatedControl = {
  nodes: [{ key: 'CR-1', type: 'changeRequest' }, { key: 'RC-1', type: 'riskControl' }],
  edges: [{ from: 'CR-1', kind: 'changes', to: 'RC-1' }],
};
for (const [key, fingerprint] of [
  ['CR-1', '48efaf2aa229bbb35655cf73b6686574cd0adbd9dde90327c55df6611ed89a7f'],
  ['RC-1', '8c26caa33782dc219104c2042e69b185058d926c64247c342c0ab65defefb0ba'],
]) {
  test(`${key} flags a changed control without a hazard and preserves the original decisions and hash`, async () => {
    const result = await computeImpact(key, createMemoryProvider(isolatedControl));
    assert.equal(result.fingerprint, fingerprint);
    assert.deepEqual(result.changed.map((i) => [i.key, i.action]), [['RC-1', 'CHANGED']]);
    assert.deepEqual(result.impacted, []);
    assert.equal(result.summary.total, 0);
    assert.equal(result.summary.safetyRelevant, true);
  });
}

test('a conditional safety action alone does not raise the safety warning', async () => {
  const graph = {
    nodes: [{ key: 'REQ-1', type: 'requirement' }, { key: 'REQ-2', type: 'requirement' }, { key: 'RC-1', type: 'riskControl' }],
    edges: [{ from: 'REQ-2', kind: 'derives', to: 'REQ-1' }, { from: 'REQ-2', kind: 'implements', to: 'RC-1' }],
  };
  const result = await computeImpact('REQ-1', createMemoryProvider(graph));
  assert.equal(result.summary.byAction.SAFETY.conditional, 1);
  assert.equal(result.summary.safetyRelevant, false);
});

test('conditional items name the item they depend on', async () => {
  const items = byKey(await computeImpact('CR-1', demo()));
  assert.equal(items['TC-11'].via, 'SRS-10');
  assert.match(items['TC-11'].why, /only if SRS-10 changes/);
  assert.equal(items['TC-1'].via, null);
});

test('every item carries the path that explains it', async () => {
  const items = byKey(await computeImpact('CR-1', demo()));
  assert.deepEqual(
    items['TC-9'].path.map((s) => `${s.from} ${s.kind}:${s.dir} ${s.to}`),
    ['CR-1 changes:out SRS-1', 'SRS-1 implements:out RC-1', 'RC-1 verifies:in TC-9'],
  );
});

test('the same graph always gives the same result and fingerprint', async () => {
  const a = await computeImpact('CR-1', demo());
  const shuffled = createMemoryProvider({
    nodes: [...DEMO_GRAPH.nodes].reverse(),
    edges: [...DEMO_GRAPH.edges].reverse(),
  });
  const b = await computeImpact('CR-1', shuffled);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.deepEqual(a.impacted.map((i) => i.key), b.impacted.map((i) => i.key));
});

test('a graph change changes the fingerprint', async () => {
  const a = await computeImpact('CR-1', demo());
  const extra = createMemoryProvider({
    nodes: DEMO_GRAPH.nodes,
    edges: [...DEMO_GRAPH.edges, { from: 'TC-3', kind: 'verifies', to: 'SRS-1' }],
  });
  const b = await computeImpact('CR-1', extra);
  assert.notEqual(a.fingerprint, b.fingerprint);
  assert.equal(byKey(b)['TC-3'].action, 'REVERIFY');
});

test('what-if on a single requirement (SRS-5, occlusion detection)', async () => {
  const result = await computeImpact('SRS-5', demo());
  assert.deepEqual(result.changed.map((i) => i.key), ['SRS-5']);
  assert.deepEqual(
    result.impacted.map((i) => `${i.key}:${i.action}`).sort(),
    [
      'HAZ-2:SAFETY', 'HAZ-3:SAFETY', 'PR-201:CODE_REVIEW', 'RC-3:SAFETY', 'SDD-5.1:REVIEW',
      'SRS-6:REVIEW', 'SYS-2:REVIEW', 'TC-5:REVERIFY', 'TC-8:REVERIFY',
    ],
  );
});

test('results are ordered strongest first', async () => {
  const result = await computeImpact('CR-1', demo());
  const actions = result.impacted.map((i) => i.action);
  assert.equal(actions[0], 'SAFETY');
  assert.equal(actions.at(-1), 'REVIEW');
  const conditionalReview = result.impacted.findIndex((i) => i.conditional && i.action === 'REVIEW');
  const definiteReview = result.impacted.findIndex((i) => !i.conditional && i.action === 'REVIEW');
  assert.ok(definiteReview < conditionalReview);
});

test('cycles in the graph do not loop forever', async () => {
  const cyclic = createMemoryProvider({
    nodes: DEMO_GRAPH.nodes,
    edges: [...DEMO_GRAPH.edges, { from: 'SYS-1', kind: 'derives', to: 'SRS-10' }],
  });
  const result = await computeImpact('CR-1', cyclic);
  assert.ok(result.impacted.length > 0);
});

test('maxDepth limits how far the ripple travels', async () => {
  const shallow = await computeImpact('CR-1', demo(), { maxDepth: 1 });
  // Depth 1 reaches SRS-1 only; nothing propagates past it.
  assert.deepEqual(shallow.changed.map((i) => i.key), ['SRS-1']);
  assert.equal(shallow.impacted.length, 0);
});

test('owners are counted per impacted item', async () => {
  const result = await computeImpact('CR-1', demo());
  const marco = result.summary.owners.find((o) => o.displayName === 'Marco Rossi');
  assert.equal(marco.items, 4); // TC-1, TC-2, TC-9, TC-11
});

test('unknown root is an error', async () => {
  await assert.rejects(() => computeImpact('NOPE-1', demo()), /Unknown item/);
});

test('shared controls expand once, equal paths break ties and a direct change outranks review', async () => {
  const nodes = [
    { key: 'CR-1', type: 'changeRequest' },
    { key: 'REQ-1', type: 'requirement' },
    { key: 'REQ-2', type: 'requirement' },
    { key: 'RC-1', type: 'riskControl', owner: { accountId: 'a' } },
    { key: 'TC-1', type: 'testCase', owner: { accountId: 'b' } },
  ];
  const edges = ['REQ-2', 'REQ-1'].flatMap((key) => [
    { from: 'CR-1', kind: 'changes', to: key },
    { from: key, kind: 'implements', to: 'RC-1' },
    { from: 'TC-1', kind: 'verifies', to: key },
  ]);
  // A second, longer route to the same test must not replace the short one.
  edges.push({ from: 'TC-1', kind: 'verifies', to: 'RC-1' });
  const provider = createMemoryProvider({ nodes, edges });
  const result = await computeImpact('CR-1', provider);
  assert.equal(result.changed.length, 2);
  assert.equal(result.impacted.length, 2);
  assert.ok(result.impacted.every((item) => item.path[0].to === 'REQ-1'));
  assert.deepEqual(result.summary.owners.map((o) => o.accountId), ['a', 'b']);
  const getNode = provider.getNode;
  provider.getNode = (key) => key === 'TC-1' ? null : getNode(key);
  assert.equal((await computeImpact('CR-1', provider)).impacted.length, 1);
});

test('model rejects unknown actions and broken fixture links', () => {
  assert.equal(actionById('SAFETY').taskVerb, 'Re-assess risk');
  assert.throws(() => actionById('UNKNOWN'), /Unknown action/);
  for (const key of ['from', 'to']) {
    const edge = { from: 'CR-1', to: 'CR-1', [key]: 'missing' };
    assert.throws(() => createMemoryProvider({ nodes: DEMO_GRAPH.nodes, edges: [edge] }), /unknown item/);
  }
});

// Live run, Dec 11: the panel and Rovo showed "page:5865473 documents AUR-6".
// Why-texts now name pages by title; keys stay in the path and fingerprint.
test('why-texts name design pages by title, not by internal key', async () => {
  const result = await computeImpact('CR-1', demo());
  const pages = result.impacted.filter((i) => i.type === 'designPage');
  assert.ok(pages.length > 0);
  for (const page of pages) {
    assert.ok(page.why.startsWith(`page "${page.title}"`), page.why);
    assert.equal(page.path.at(-1).to, page.key);
  }
});
