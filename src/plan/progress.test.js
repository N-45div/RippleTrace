import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planProgress, taskStatus } from './progress.js';
import { taskItems } from './record.js';
import { computeImpact } from '../engine/impact.js';
import { createMemoryProvider } from '../engine/memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';

const analysisOf = (key) => computeImpact(key, createMemoryProvider(DEMO_GRAPH));

test('the done category counts even for custom statuses, missing fields do not', () => {
  assert.deepEqual(taskStatus({ fields: { status: { name: 'Shipped', statusCategory: { key: 'done' } } } }),
    { done: true, status: 'Shipped' });
  assert.deepEqual(taskStatus({}), { done: false, status: 'unknown' });
});

for (const root of ['CR-1', 'SRS-1', 'RC-1']) {
  test(`progress for ${root} counts unreadable tasks as outstanding and survives JSON`, async () => {
    const analysis = await analysisOf(root);
    const tasks = taskItems(analysis).map((i, index) => ({ itemKey: i.key, key: `AUR-${index}` }));
    const done = { status: 'Resolved', done: true };
    const result = planProgress(analysis, { fingerprint: analysis.fingerprint, tasks }, new Map([['AUR-0', done]]));
    assert.equal(result.planMatches, true);
    assert.deepEqual(result.progress, { total: tasks.length, done: 1, ratio: 1 / tasks.length });
    assert.deepEqual(JSON.parse(JSON.stringify(result)).taskStatuses['AUR-0'], done);
    assert.deepEqual(result.taskStatuses['AUR-1'], { done: false, status: 'Unavailable' });
    assert.deepEqual(result.drift, { added: [], removed: [], addedLabels: [], removedLabels: [] });
  });
}

test('drift compares only definite tasks and gives old, removed remote items a readable fallback', () => {
  const analysis = { fingerprint: 'after', impacted: [
    { key: 'page:123', type: 'designPage', title: 'Updated design', action: 'REVIEW' },
    { key: 'AUR-1', conditional: true },
    { key: 'AUR-2', conditional: true },
  ] };
  const tasks = ['pr:ari', 'page:987', 'AUR-2', 'AUR-3'].map((itemKey, index) => ({ itemKey, key: `AA-${index}` }));
  const { drift } = planProgress(analysis, { fingerprint: 'before', tasks }, new Map());
  assert.deepEqual(drift.added, ['page:123']);
  assert.deepEqual(drift.addedLabels, ['page "Updated design"']);
  assert.deepEqual(drift.removed, ['pr:ari', 'page:987', 'AUR-2', 'AUR-3']);
  assert.deepEqual(drift.removedLabels, ['Pull request (task AA-0)', 'Design page (task AA-1)', 'AUR-2', 'AUR-3']);
});

test('an empty task diff does not hide a changed fingerprint', () => {
  const result = planProgress({ impacted: [], fingerprint: 'new' }, { fingerprint: 'old' }, new Map());
  assert.equal(result.planMatches, false);
  assert.deepEqual(result.drift.added, []);
  assert.deepEqual(result.drift.removed, []);
  assert.equal(result.progress.ratio, 0);
});
