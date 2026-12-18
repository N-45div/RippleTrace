import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASK_PROPERTY, createBatches, followUps, remainingTasks, targetFor, checkPlanSize } from './tasks.js';
import { reviewerDecision, reviewerStatus } from './reviewer.js';
import { chooseSpace } from './destination.js';
import { ISSUE_TYPES } from '../jira/schema.js';

const items = Array.from({ length: 3 }, (_, i) => ({
  key: `TC-${i}`, type: 'testCase', action: 'REVERIFY', owner: { accountId: 'owner' },
}));
const analysis = { impacted: items };

test('partial bulk create never pairs a returned task with a failed target or duplicates it on retry', async () => {
  const saved = [];
  const children = [];
  const bulk = async (batch) => {
    // A missing middle element would shift every subsequent key if we zipped.
    for (const item of [batch[0], batch[2]]) {
      children.push({ key: `AA-${children.length}`, properties: { [TASK_PROPERTY]: targetFor(item) } });
    }
    return { issues: children, errors: [{ failedElementNumber: 1 }] };
  };
  await assert.rejects(createBatches(items, bulk, (keys) => saved.push(...keys)), /created 2 of 3/);
  assert.deepEqual(saved, ['AA-0', 'AA-1']);
  const { recovered, todo } = remainingTasks(analysis, null, [{ key: 'AA-9' }, ...children]);
  assert.deepEqual(recovered.map((task) => task.itemKey), ['TC-0', 'TC-2']);
  assert.deepEqual(todo, [items[1]]);
  const fresh = await createBatches(todo, async () => ({ issues: [{ key: 'AA-2' }] }), assert.fail);
  assert.deepEqual(fresh, [{ key: 'AA-2', ...targetFor(items[1]) }]);
  const previous = { tasks: [...recovered, ...fresh] };
  assert.deepEqual(remainingTasks(analysis, previous, children), { earlier: previous.tasks, recovered: [], todo: [] });
});

test('successes from prior batches survive a later Jira failure', async () => {
  const saved = [];
  const bulk = async (batch) => {
    if (batch.length === 1) throw new Error('timeout');
    return { issues: batch.map((_, index) => ({ key: `AA-${index}` })) };
  };
  await assert.rejects(createBatches(Array(51).fill(items[0]), bulk, (keys) => saved.push(...keys)), /timeout/);
  assert.equal(saved.length, 50);
  const checkpoints = [];
  const partial = async (batch) => batch.length === 1 ? {} : bulk(batch);
  await assert.rejects(createBatches(Array(51).fill(items[0]), partial, (keys) => checkpoints.push(keys)), /0 of 1/);
  assert.deepEqual(checkpoints, [saved, saved]);
  await assert.rejects(createBatches(items, async () => ({}), (keys) => assert.deepEqual(keys, [])), /0 of 3/);
  checkPlanSize({ tasks: [] }, items);
  assert.throws(() => checkPlanSize({ tasks: [] }, Array(500).fill(items[0])), /too large/);
});

test('assignment is separate from creation, only definite tests are labelled and PRs get no Jira link', () => {
  const impacted = [
    items[0], { ...items[1], conditional: true },
    { key: 'PR-1', type: 'pullRequest', action: 'CODE_REVIEW', owner: { accountId: 'author' } },
    { key: 'AA-9', type: 'requirement', action: 'REVIEW' },
  ];
  const tasks = [impacted[0], impacted[2], impacted[3]].map((item, i) => ({ key: `AA-${i}`, ...targetFor(item) }));
  assert.deepEqual(followUps({ impacted }, tasks, (item) => Boolean(ISSUE_TYPES[item.type])), [
    { kind: 'assign', key: 'AA-0', accountId: 'owner' },
    { kind: 'link', key: 'AA-0', itemKey: 'TC-0' },
    { kind: 'assign', key: 'AA-1', accountId: 'author' },
    { kind: 'link', key: 'AA-2', itemKey: 'AA-9' },
    { kind: 'label', key: 'TC-0' },
  ]);
});

test('independence only follows from two known, different people', () => {
  assert.equal(reviewerStatus(reviewerDecision('a', 'b')), 'yes');
  assert.equal(reviewerStatus(reviewerDecision('a', 'a')), 'no');
  for (const decision of [reviewerDecision('a', null), reviewerDecision(null, 'b')]) {
    assert.equal(decision.independentReviewer, false);
    assert.equal(reviewerStatus(decision), 'unknown');
  }
  assert.equal(reviewerStatus({}), 'unknown');
});

test('design space takes precedence, fallback checks page-create operations and handles denied reads', async () => {
  const space = { key: 'AURDESIGN', id: '1' };
  assert.deepEqual(await chooseSpace(space.key, 'AUR', { findDesign: async () => space }), { ...space, fallback: false });
  const deps = {
    findDesign: async () => null,
    listSpaces: async () => [{ key: 'OTHER', id: '2' }, { key: 'AUR', id: '3' }, { key: 'HIDDEN', id: '4' }],
    operations: async (id) => {
      if (id === '4') throw new Error('denied');
      return [{ operation: 'create', targetType: 'page' }];
    },
    mapLimit: async (batch, limit, fn) => Promise.all(batch.map(fn)),
  };
  assert.deepEqual(await chooseSpace(space.key, 'AUR', deps), { key: 'AUR', id: '3', fallback: true });
  deps.operations = async () => [{ operation: 'read', targetType: 'page' }, { operation: 'create', targetType: 'blogpost' }];
  await assert.rejects(chooseSpace(space.key, 'AUR', deps), /no writable fallback/);
});
