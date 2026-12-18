import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemRef, projectRef, formatAnalysis, explainItem, formatGaps } from './format.js';
import { computeImpact } from '../engine/impact.js';
import { createMemoryProvider } from '../engine/memory-provider.js';
import { findGaps } from '../engine/gaps.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';
import { NODE_TYPE_LABELS, EDGE_LABELS } from '../engine/model.js';

// An analysis shaped like analyzeIssue's answer, from the demo graph.
async function demoAnalysis(root = 'CR-1') {
  const r = await computeImpact(root, createMemoryProvider(DEMO_GRAPH));
  const decorate = (i) => ({
    ...i,
    typeLabel: NODE_TYPE_LABELS[i.type],
    trail: (i.path ?? []).map((s) => `${s.from} ${EDGE_LABELS[s.kind][s.dir]} ${s.to}`),
  });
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

test('item and project references are validated strictly', () => {
  assert.equal(itemRef(' srs-1 '), 'SRS-1');
  assert.equal(itemRef('SDD-4.2'), 'SDD-4.2');
  assert.equal(itemRef('AUR-12'), 'AUR-12');
  assert.equal(itemRef('AUR-1" OR project = X'), null);
  assert.equal(itemRef(''), null);
  assert.equal(projectRef('aur'), 'AUR');
  assert.equal(projectRef('A B'), null);
});

test('the analysis answer separates definite from conditional items and never claims compliance', async () => {
  const answer = formatAnalysis(await demoAnalysis(), null);
  assert.equal(answer.definitelyAffected.length, 10);
  assert.equal(answer.affectedOnlyIf.length, 3);
  assert.ok(answer.affectedOnlyIf.every((i) => i.onlyIfChanged));
  assert.match(answer.summary, /Safety-relevant: yes/);
  assert.match(answer.note, /does not establish compliance/);
  assert.equal(answer.approvedPlan, 'none yet');
});

test('a stored plan is reported with whether it still matches', async () => {
  const analysis = await demoAnalysis();
  const plan = { approvedAt: '2026-12-07T10:00:00Z', tasks: [{}, {}], fingerprint: 'old', record: { url: 'https://x' } };
  assert.equal(formatAnalysis(analysis, plan).approvedPlan.stillMatches, false);
  assert.equal(formatAnalysis(analysis, { ...plan, fingerprint: analysis.fingerprint }).approvedPlan.stillMatches, true);
});

test('explain gives the link path for an affected item', async () => {
  const answer = explainItem(await demoAnalysis(), 'HAZ-1');
  assert.equal(answer.affected, true);
  assert.equal(answer.action, 'Safety re-assessment');
  assert.deepEqual(answer.linkPath, ['CR-1 changes SRS-1', 'SRS-1 implements RC-1', 'RC-1 mitigates HAZ-1']);
});

test('explain says plainly when an item is not affected', async () => {
  const answer = explainItem(await demoAnalysis(), 'TC-5');
  assert.equal(answer.affected, false);
  assert.match(answer.result, /not affected/);
});

test('explanations use page titles and handle unsupported roots', () => {
  const page = { key: 'page:999', title: 'SDD-4.2: Design', type: 'designPage' };
  assert.equal(explainItem({ supported: true, changed: [], impacted: [page] }, 'SDD-4.2').item, page.title);
  assert.match(explainItem({ supported: false, root: { key: 'AA-1' } }, 'TC-1').result, /work item/);
});

test('gaps answer lists coverage and each gap', async () => {
  const gaps = await findGaps(createMemoryProvider(DEMO_GRAPH));
  const answer = formatGaps({
    projectKey: 'AUR',
    scanned: 36,
    coverage: { requirements: { covered: 9, total: 10 }, riskControls: { covered: 4, total: 5 }, hazards: { covered: 4, total: 4 } },
    gaps: gaps.map((g) => ({ ...g, typeLabel: NODE_TYPE_LABELS[g.type] })),
  });
  assert.equal(answer.coverage.riskControlsVerified, '4/5');
  assert.deepEqual(answer.gaps.map((g) => g.item), ['RC-5', 'SRS-8']);
});
