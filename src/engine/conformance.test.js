// Compare decisions by key. The Lean model leaves out fingerprint, via, path,
// why, titles and order. This test makes no claims about those fields.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { closureDecision } from '../gate/decide.js';
import { computeImpact } from './impact.js';
import { createMemoryProvider } from './memory-provider.js';
import { ACTIONS, EDGE_KINDS, NODE_TYPES } from './model.js';
import { rulesFor } from './rules.js';

function readVectors(name) {
  const url = new URL('../../formal/vectors/' + name + '.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

const inputs = readVectors('inputs');
const expected = readVectors('expected');

// Case order is immaterial. A duplicate id must not hide a missing case.
function pairCases(cases, answers, label) {
  const ids = new Set(cases.map((c) => c.id));
  const byId = new Map(answers.map((a) => [a.id, a]));
  assert.equal(ids.size, cases.length, label + ' has duplicate input ids');
  assert.equal(byId.size, answers.length, label + ' has duplicate answer ids');
  assert.deepEqual(new Set(byId.keys()), ids, label + ' ids differ');
  return cases.map((c) => [c, byId.get(c.id)]);
}

test('conformance cases cover every action, both conditional values and both gate answers', () => {
  assert.equal(inputs.rules.length, 686);
  assert.equal(inputs.graphs.length, 276);
  const demo = inputs.graphs.filter((g) => g.id.startsWith('demo-'));
  const random = inputs.graphs.filter((g) => g.id.startsWith('random-'));
  assert.equal(demo.length, 19);
  assert.equal(random.length, 240);
  assert.equal(random.filter((g) => g.gates.length > 0).length, 100);

  const allGates = inputs.graphs.flatMap((g) => g.gates);
  const answers = expected.graphs.flatMap((g) => g.gates);
  assert.equal(allGates.length, 112);
  pairCases(allGates, answers, 'gates');
  const randomAnswers = expected.graphs
    .filter((g) => g.id.startsWith('random-'))
    .flatMap((g) => g.gates);
  const items = expected.graphs.flatMap((g) => g.items);
  assert.deepEqual(new Set(items.map((i) => i.action)), new Set(Object.keys(ACTIONS)));
  assert.deepEqual(new Set(items.map((i) => i.conditional)), new Set([true, false]));
  assert.deepEqual(new Set(answers.map((a) => a.ready)), new Set([true, false]));
  assert.deepEqual(new Set(randomAnswers.map((a) => a.ready)), new Set([true, false]));
});

test('rulesFor matches the Lean model on all 686 combinations', () => {
  // Every combination must occur exactly once, including those without a rule.
  const remaining = new Set();
  for (const at of Object.values(NODE_TYPES)) {
    for (const kind of Object.values(EDGE_KINDS)) {
      for (const dir of ['in', 'out']) {
        for (const to of Object.values(NODE_TYPES)) remaining.add([at, kind, dir, to].join('/'));
      }
    }
  }

  for (const [input, answer] of pairCases(inputs.rules, expected.rules, 'rules')) {
    const { atType, kind, dir, toType } = input;
    const combo = [atType, kind, dir, toType].join('/');
    assert.ok(remaining.delete(combo), 'repeated or unknown combination ' + combo);
    const matches = rulesFor(atType, kind, dir, toType);
    assert.ok(matches.length <= 1, 'multiple rules for ' + combo);
    const [rule] = matches;
    const actual = rule ? { action: rule.action, propagate: rule.propagate } : null;
    assert.deepEqual(actual, answer.rule, input.id + ' ' + combo);
  }
  assert.equal(remaining.size, 0, 'missing rule combinations');
});

function byKey(items, label) {
  const result = new Map();
  for (const { key, action, conditional, depth } of items) {
    assert.ok(!result.has(key), label + ' repeated item ' + key);
    result.set(key, { action, conditional, depth });
  }
  return result;
}

function runGate(analysis, nodes, plan) {
  const statuses = new Map();
  if (plan === null) return closureDecision(analysis, null, statuses);
  const tasks = plan.map(([item, status], i) => {
    const key = 'TASK-' + i;
    if (status !== null) statuses.set(key, { status, done: status === 'done' });
    return { key, itemKey: nodes[item].key };
  });
  return closureDecision(analysis, { tasks }, statuses);
}

test('computeImpact and closureDecision match the Lean model on these cases', async () => {
  for (const [graph, answer] of pairCases(inputs.graphs, expected.graphs, 'graphs')) {
    const { id, nodes, root, maxDepth } = graph;
    const edges = graph.edges.map(([from, kind, to]) => ({
      from: nodes[from].key, kind, to: nodes[to].key,
    }));
    const provider = createMemoryProvider({ nodes, edges });
    const analysis = await computeImpact(nodes[root].key, provider, { maxDepth });
    const actual = byKey([...analysis.changed, ...analysis.impacted], id);
    const wanted = byKey(answer.items, id);
    assert.deepEqual(new Set(actual.keys()), new Set(wanted.keys()), id + ' reported keys');
    for (const [key, decision] of wanted) {
      assert.deepEqual(actual.get(key), decision, id + ' item ' + key);
    }

    for (const [gate, result] of pairCases(graph.gates, answer.gates, id + ' gates')) {
      const { ready, uncovered } = runGate(analysis, nodes, gate.plan);
      assert.equal(ready, result.ready, gate.id + ' ready');
      assert.ok(Array.isArray(uncovered), gate.id + ' missing uncovered keys');
      assert.deepEqual(new Set(uncovered), new Set(result.uncovered), gate.id + ' uncovered keys');
    }
  }
});
