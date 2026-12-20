import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskItems, taskSummary, taskDescription, recordTitle, recordBody } from './record.js';
import { computeImpact } from '../engine/impact.js';
import { displayItems } from '../engine/display.js';
import { createMemoryProvider } from '../engine/memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';
import { NODE_TYPE_LABELS, RULESET_PROVENANCE } from '../engine/model.js';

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

test('the record puts the Lean model note directly after the ruleset and fingerprint', async () => {
  const analysis = await demoAnalysis();
  const body = recordBody(analysis, { approvedAt: '2026-12-07T10:00:00Z' }, 'https://s.atlassian.net');
  const ruleSet = `<p>Rule set ${analysis.ruleset} · Fingerprint <code>${analysis.fingerprint}</code>.</p>`;
  assert.ok(body.includes(`${ruleSet}<p>${RULESET_PROVENANCE}</p>`));
});

test('all three record tables use the full Confluence page width', async () => {
  const body = recordBody(await demoAnalysis(), { approvedAt: '2026-12-07T10:00:00Z' }, 'https://s.atlassian.net');
  const tables = body.match(/<table\b[^>]*>/g);
  assert.deepEqual(tables, Array(3).fill('<table data-layout="full-width">'));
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

test('record escapes trace paths and owners, records review, supersession and Graph context', async () => {
  const analysis = await demoAnalysis();
  const item = analysis.impacted[0];
  item.trail = ['First & next', 'Then <review>'];
  item.owner = { accountId: 'acc"1' };
  item.url = 'https://example.org/?one=1&two=2';
  analysis.stats = { teamworkGraph: { queries: 5, failed: 1, pageOwners: 2, pullRequests: 3 } };
  analysis.teams = { groups: [{ name: 'Safety & QA', items: 2 }], unavailable: 1 };
  analysis.deployment = { warning: 'Check production', unavailable: 'Partial', deployments: [
    { name: 'Build <1>', environment: 'PRODUCTION', state: 'SUCCESSFUL', keys: ['AA-1'] },
    { name: 'Build 2', state: 'PENDING', keys: ['AA-2'] },
  ] };
  const approval = { approvedAt: '2026-12-08', independentReviewer: true, supersedes: 'previous&hash' };
  const body = recordBody(analysis, approval, 'https://example.org');
  assert.match(body, /First &amp; next → Then &lt;review&gt;/);
  assert.match(body, /ri:account-id="acc&quot;1"/);
  assert.match(body, /Independent reviewer · yes\. The approver differs from the reporter/);
  assert.doesNotMatch(body, /independentReviewer|Independent review is recommended/);
  assert.match(body, /previous&amp;hash/);
  assert.match(body, /5 queries, 1 incomplete or failed/);
  assert.match(body, /Safety &amp; QA/);
  assert.match(body, /Build &lt;1&gt; · PRODUCTION · SUCCESSFUL/);
  assert.match(body, /Check production/);
  assert.match(body, /Teamwork Graph found 3 pull requests and 2 page owners/);
  assert.match(JSON.stringify(taskDescription(item, analysis)), /https:\/\/example.org/);
});

test('a changed control with no downstream items is still a safety-relevant change in the record', async () => {
  const graph = { nodes: [{ key: 'RC-1', type: 'riskControl', title: 'Limit bolus' }], edges: [] };
  const impact = await computeImpact('RC-1', createMemoryProvider(graph));
  const analysis = { ...impact, ...displayItems(impact), root: { ...impact.root, typeLabel: 'Risk Control' } };
  const body = recordBody(analysis, { approvedAt: '2026-12-18' }, '');
  assert.match(body, /Changed items.*Limit bolus/);
  assert.match(body, /0 downstream items · 0 definitely affected · 0 conditional\. Safety-relevant · yes/);
});

test('the approval record states self-review in words, uses UTC and keeps the complete fingerprint', async () => {
  const analysis = await demoAnalysis();
  analysis.stats = { teamworkGraph: { queries: 1, failed: 0, pageOwners: 1, pullRequests: 1 } };
  analysis.teams = { groups: [{ name: 'Atlas', items: 1 }] };
  analysis.summary = { total: 1, definite: 1, conditional: 0, safetyRelevant: false };
  const approval = { approvedAt: '2026-12-18T14:41:30.880Z', independentReviewer: false, reviewerKnown: true };
  const body = recordBody(analysis, approval, '');
  assert.match(body, /18 Dec 2026, 14:41:30 UTC/);
  assert.ok(body.includes(`<code>${analysis.fingerprint}</code>`));
  assert.match(body, /Independent reviewer · no\. The approver is also the reporter\. Independent review is recommended\. This check is advisory\./);
  assert.match(body, /1 pull request and 1 page owner \(1 query\)/);
  assert.match(body, /Atlas · 1 affected item<\/p>/);
  assert.match(body, /1 downstream item ·/);
  assert.doesNotMatch(body, /independentReviewer|2026-12-18T|1 affected items|1 page owners/);
  assert.equal(approval.independentReviewer, false);
  assert.match(recordBody(analysis, {}, ''), /Approval time unknown/);
});

test('the record shows five team names verbatim and counts the rest once', async () => {
  const analysis = await demoAnalysis();
  analysis.teams = { groups: Array.from({ length: 20 }, (_, i) => ({ name: i ? 'Group ' + i : 'Team Atlas', items: 1 })) };
  const body = recordBody(analysis, { approvedAt: '2026-12-18' }, '');
  assert.match(body, /<p>Team Atlas · /);
  assert.doesNotMatch(body, /Team Team Atlas|Group 5/);
  assert.equal(body.match(/<p>Group /g).length, 4);
  assert.equal(body.match(/and 15 more teams/g).length, 1);
});

test('records tolerate missing reviewer data and empty tables without exposing internal identifiers', async () => {
  const analysis = await demoAnalysis();
  const item = { ...analysis.impacted[0], type: 'designPage', key: 'page:999', owner: null, taskVerb: null, title: '' };
  analysis.changed = [];
  analysis.impacted = [item];
  analysis.summary.safetyRelevant = false;
  const body = recordBody(analysis, { approvedAt: '2026-12-08', independentReviewer: false, reviewerKnown: false }, 'https://example.org');
  assert.match(body, /Reviewer independence is unknown/);
  assert.doesNotMatch(body, /independentReviewer|also the reporter/);
  assert.match(body, /Unassigned/);
  assert.doesNotMatch(body + taskSummary(item) + JSON.stringify(taskDescription(item, analysis)), /page:999/);
});
