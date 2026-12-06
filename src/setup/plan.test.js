import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  demoKeyOf,
  planIssueTypes,
  planLinkTypes,
  indexDemoIssues,
  planItems,
  issueFieldsFor,
  existingLinkSet,
  planLinks,
  designPageBody,
} from './plan.js';
import { DEMO_LABEL, EDGE_KIND_BY_LINK_TYPE } from '../jira/schema.js';
import { NODES, EDGES } from '../demo/insulin-pump.js';

test('demoKeyOf reads the demo prefix only', () => {
  assert.equal(demoKeyOf('SRS-1: Maximum single bolus'), 'SRS-1');
  assert.equal(demoKeyOf('SDD-4.2: Dose limiter'), 'SDD-4.2');
  assert.equal(demoKeyOf('Fix login bug'), null);
  assert.equal(demoKeyOf(undefined), null);
});

test('planIssueTypes ignores team-managed types and matches names case-insensitively', () => {
  const plan = planIssueTypes([
    { id: '1', name: 'requirement' },
    { id: '2', name: 'Hazard', scope: { type: 'PROJECT' } },
    { id: '3', name: 'Task' },
  ]);
  assert.deepEqual(plan.ids, { requirement: '1' });
  assert.deepEqual(plan.missing.sort(), ['changeRequest', 'hazard', 'riskControl', 'testCase']);
});

test('planLinkTypes reports conflicts instead of overwriting', () => {
  const plan = planLinkTypes([
    { name: 'Verifies', outward: 'tests', inward: 'is tested by' },
    { name: 'Changes', outward: 'changes', inward: 'is changed by' },
  ]);
  assert.deepEqual(plan.missing.sort(), ['derives', 'implements', 'mitigates']);
  assert.equal(plan.conflicts.length, 1);
  assert.match(plan.conflicts[0], /Verifies/);
});

test('only labelled issues are treated as earlier demo items', () => {
  const issues = [
    { key: 'AUR-1', fields: { summary: 'CR-1: Raise maximum single bolus', labels: [] } },
    { key: 'AUR-2', fields: { summary: 'SRS-1: Max bolus', labels: [DEMO_LABEL] } },
  ];
  const byDemoKey = indexDemoIssues(issues);
  assert.deepEqual([...byDemoKey.keys()], ['SRS-1']);

  const todo = planItems(NODES, byDemoKey).map((n) => n.key);
  assert.ok(todo.includes('CR-1'), 'unlabelled CR-1 is created again');
  assert.ok(!todo.includes('SRS-1'));
  assert.ok(!todo.includes('SDD-4.2'), 'design pages are not work items');
  assert.ok(!todo.includes('PR-182'), 'pull requests are not work items');
});

test('the demo has 36 work items', () => {
  assert.equal(planItems(NODES, new Map()).length, 36);
});

test('issueFieldsFor builds a labelled item with an ADF description', () => {
  const node = NODES.find((n) => n.key === 'RC-1');
  const fields = issueFieldsFor(node, 10000, { riskControl: '10042' });
  assert.equal(fields.summary, 'RC-1: Hard limit on single bolus size');
  assert.deepEqual(fields.issuetype, { id: '10042' });
  assert.deepEqual(fields.project, { id: '10000' });
  assert.deepEqual(fields.labels, [DEMO_LABEL]);
  assert.equal(fields.description.type, 'doc');
  assert.match(JSON.stringify(fields.description), /Lena Weber/);
});

test('existing links are read in canonical direction from either side', () => {
  const issues = [
    // AUR-10 (TC-1) verifies AUR-5 (SRS-1), seen from the test's side...
    { key: 'AUR-10', fields: { issuelinks: [{ type: { name: 'Verifies' }, outwardIssue: { key: 'AUR-5' } }] } },
    // ...and from the requirement's side.
    { key: 'AUR-5', fields: { issuelinks: [{ type: { name: 'Verifies' }, inwardIssue: { key: 'AUR-10' } }] } },
    { key: 'AUR-6', fields: { issuelinks: [{ type: { name: 'Blocks' }, outwardIssue: { key: 'AUR-7' } }] } },
  ];
  const set = existingLinkSet(issues, EDGE_KIND_BY_LINK_TYPE);
  assert.deepEqual([...set], ['verifies|AUR-10|AUR-5']);
});

test('planLinks skips non-Jira edges, missing ends and existing links', () => {
  const keys = new Map(NODES.filter((n) => !['designPage', 'pullRequest'].includes(n.type)).map((n, i) => [n.key, `AUR-${i + 2}`]));
  const all = planLinks(EDGES, keys, new Set());
  assert.equal(all.length, 38);
  assert.ok(all.every((l) => !['documents', 'codes'].includes(l.kind)));

  const first = all[0];
  const again = planLinks(EDGES, keys, new Set([`${first.kind}|${first.from}|${first.to}`]));
  assert.equal(again.length, 37);
});

test('designPageBody escapes text and links to Jira', () => {
  const node = { title: 'A <b> & C', owner: { displayName: 'Priya Raman', role: 'Lead' } };
  const body = designPageBody(node, [{ demoKey: 'SRS-1', title: 'x < y', jiraKey: 'AUR-5' }], 'https://s.atlassian.net');
  assert.match(body, /href="https:\/\/s\.atlassian\.net\/browse\/AUR-5"/);
  assert.match(body, /x &lt; y/);
  assert.match(body, /A &lt;b&gt; &amp; C/);
});
