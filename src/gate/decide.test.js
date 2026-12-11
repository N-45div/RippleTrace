import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closureDecision, gateMessage } from './decide.js';
import { taskItems } from '../plan/record.js';
import { computeImpact } from '../engine/impact.js';
import { createMemoryProvider } from '../engine/memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';

// The demo analysis of CR-1 (10 definitely affected items need a task).
const analysisOf = async (graph = DEMO_GRAPH) => computeImpact('CR-1', createMemoryProvider(graph));

// A plan with one task per item that needs one, as approvePlan() stores it.
const planFor = (analysis) => ({
  fingerprint: analysis.fingerprint,
  tasks: taskItems(analysis).map((item, i) => ({ key: `AUR-${100 + i}`, itemKey: item.key, action: item.action })),
});

const allDone = (plan) => new Map(plan.tasks.map((t) => [t.key, { done: true, status: 'Done' }]));

test('no approved plan blocks closure', async () => {
  const decision = closureDecision(await analysisOf(), null, new Map());
  assert.equal(decision.ready, false);
  assert.match(decision.reasons[0], /No re-verification plan has been approved for CR-1/);
});

test('an approved plan with every task done allows closure', async () => {
  const analysis = await analysisOf();
  const plan = planFor(analysis);
  assert.equal(plan.tasks.length, 10);
  const decision = closureDecision(analysis, plan, allDone(plan));
  assert.equal(decision.ready, true);
  assert.deepEqual(decision.reasons, []);
  assert.equal(decision.done, 10);
});

test('open and unreadable tasks block closure and are named', async () => {
  const analysis = await analysisOf();
  const plan = planFor(analysis);
  const status = allDone(plan);
  status.set('AUR-101', { done: false, status: 'In Progress' });
  status.delete('AUR-102'); // deleted or hidden: not evidence of anything

  const decision = closureDecision(analysis, plan, status);
  assert.equal(decision.ready, false);
  assert.deepEqual(decision.openTasks, [
    { key: 'AUR-101', status: 'In Progress' },
    { key: 'AUR-102', status: 'not found' },
  ]);
  assert.equal(decision.reasons[0], '2 of 10 re-verification tasks are not done: AUR-101, AUR-102.');
  assert.match(gateMessage(decision), /^Ripple Trace: this change cannot be closed yet\. 2 of 10/);
});

test('long lists of open tasks are shortened', async () => {
  const analysis = await analysisOf();
  const plan = planFor(analysis);
  const decision = closureDecision(analysis, plan, new Map());
  assert.equal(decision.reasons[0], '10 of 10 re-verification tasks are not done: AUR-100, AUR-101, AUR-102, AUR-103, AUR-104 and 5 more.');
});

test('an item that became affected after approval blocks closure', async () => {
  const before = await analysisOf();
  const plan = planFor(before);

  // After approval someone links the orphan test TC-10 to SRS-1 (changed by CR-1).
  const graph = { ...DEMO_GRAPH, edges: [...DEMO_GRAPH.edges, { from: 'TC-10', kind: 'verifies', to: 'SRS-1' }] };
  const after = await analysisOf(graph);

  const decision = closureDecision(after, plan, allDone(plan));
  assert.equal(decision.ready, false);
  assert.deepEqual(decision.uncovered, ['TC-10']);
  assert.match(decision.reasons[0], /1 affected item has no task in the approved plan/);
});

test('pull requests from Teamwork Graph do not count for coverage', async () => {
  const analysis = await analysisOf();
  const plan = planFor(analysis);
  // A PR the gate cannot see (it runs without a user, so without the graph).
  analysis.impacted.push({ ...analysis.impacted.find((i) => i.action === 'CODE_REVIEW'), key: 'pr:ari-1', source: 'teamwork-graph' });
  assert.equal(closureDecision(analysis, plan, allDone(plan)).ready, true);
});
