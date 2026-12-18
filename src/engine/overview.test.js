import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeOverview, overviewTaskKeys } from './overview.js';
import { PLAN_PROPERTY } from '../plan/record.js';

test('overview separates task completion from approval and tolerates legacy plans', () => {
  const planned = (key, plan) => ({ key, properties: { [PLAN_PROPERTY]: plan } });
  const issues = [
    { key: 'AA-1', fields: { summary: 'Pending', assignee: { displayName: 'Jo' }, status: { name: 'New' } } },
    planned('AA-2', { approvedAt: '2026-10-12T10:04:00Z', tasks: [{ key: 'AA-7' }], record: { url: 'https://example.org/wiki/page' } }),
    planned('AA-3', { independentReviewer: false, tasks: [{ key: 'AA-8' }, { key: 'AA-9' }, { key: 'AA-7' }], recordError: 'Denied' }),
    planned('AA-4', {}),
  ];
  const statuses = new Map([['AA-7', { done: true }], ['AA-8', { done: false }]]);
  assert.deepEqual(overviewTaskKeys(issues), ['AA-7', 'AA-8', 'AA-9']);
  const result = changeOverview(issues, statuses, 'https://example.org');
  assert.deepEqual([result.total, result.approved, result.awaiting, result.outstanding], [4, 3, 1, 2]);
  assert.deepEqual(result.chart.map((r) => r.requests), [1, 1, 1, 1]);
  const [pending, complete, open, empty] = result.rows;
  assert.equal(pending.url, 'https://example.org/browse/AA-1');
  assert.equal(pending.stage, 'Awaiting plan');
  assert.equal(pending.assignee, 'Jo');
  assert.equal(complete.stage, 'Tasks done');
  assert.equal(complete.approvedOn, '2026-10-12');
  assert.equal(complete.independent, 'unknown');
  assert.equal(complete.recordUrl, 'https://example.org/wiki/page');
  assert.equal(open.unavailable, 1);
  assert.equal(open.ratio, 1 / 3);
  assert.equal(open.recordError, true);
  assert.equal(open.independent, 'no');
  assert.equal(empty.stage, 'No tasks');
  assert.equal(empty.ratio, 0);
});

test('no changes means zero counts, including chart values', () => {
  const result = changeOverview([], new Map(), 'https://example.org');
  assert.equal(result.total, 0);
  assert.equal(result.outstanding, 0);
  assert.ok(result.chart.every((entry) => entry.requests === 0));
});
