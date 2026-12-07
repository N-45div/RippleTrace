import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskItems, taskSummary, taskDescription, recordTitle, recordBody } from './record.js';
import { computeImpact } from '../engine/impact.js';
import { createMemoryProvider } from '../engine/memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';
import { NODE_TYPE_LABELS } from '../engine/model.js';

// An analysis shaped like analyzeIssue's answer, from the demo graph.
async function demoAnalysis() {
  const r = await computeImpact('CR-1', createMemoryProvider(DEMO_GRAPH));
  const decorate = (i) => ({ ...i, typeLabel: NODE_TYPE_LABELS[i.type] });
  return {
    supported: true,
    ruleset: r.ruleset,
    root: decorate(r.root),
    changed: r.changed.map(decorate),
    impacted: r.impacted.map(decorate),
    summary: r.summary,
    fingerprint: r.fingerprint,
  };
}

test('tasks are created only for definitely affected items', async () => {
  const analysis = await demoAnalysis();
  const items = taskItems(analysis);
  assert.equal(items.length, analysis.summary.definite);
  assert.ok(items.every((i) => !i.conditional));
  assert.deepEqual(items.map((i) => i.key).sort(), ['HAZ-1', 'PR-182', 'RC-1', 'SDD-4.2', 'SRS-10', 'SRS-2', 'SYS-1', 'TC-1', 'TC-2', 'TC-9']);
});

test('task summaries are readable and within Jira limits', async () => {
  const analysis = await demoAnalysis();
  const tc1 = analysis.impacted.find((i) => i.key === 'TC-1');
  assert.equal(taskSummary(tc1), 'Re-verify: Bolus of exactly 25 U is delivered');
  const long = { ...tc1, title: 'x'.repeat(400) };
  assert.ok(taskSummary(long).length <= 250);
});

test('task description cites the reason, the standard and the fingerprint', async () => {
  const analysis = await demoAnalysis();
  const json = JSON.stringify(taskDescription(analysis.impacted[0], analysis));
  assert.match(json, /IEC 62304/);
  assert.match(json, new RegExp(analysis.fingerprint.slice(0, 12)));
});

test('the audit record lists every item, links tasks and never claims compliance', async () => {
  const analysis = await demoAnalysis();
  const approval = { accountId: 'abc-123', approvedAt: '2026-12-07T10:00:00.000Z', tasks: [{ key: 'AUR-50', itemKey: 'TC-1' }] };
  const body = recordBody(analysis, approval, 'https://s.atlassian.net');
  for (const item of analysis.impacted) assert.ok(body.includes(item.title), `record mentions ${item.key}`);
  assert.match(body, /ri:account-id="abc-123"/);
  assert.match(body, /href="https:\/\/s\.atlassian\.net\/browse\/AUR-50"/);
  assert.match(body, new RegExp(analysis.fingerprint));
  assert.match(body, /does not by itself establish compliance/);
  assert.equal(recordTitle(analysis, approval.approvedAt), `Change Impact Analysis CR-1 2026-12-07 ${analysis.fingerprint.slice(0, 8)}`);
});
