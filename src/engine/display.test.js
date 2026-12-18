import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { displayItems, labelOf, provenance } from './display.js';
import { RULESET_VERSION } from './model.js';
import { computeImpact } from './impact.js';
import { createMemoryProvider } from './memory-provider.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';

test('the ruleset in the footer matches the Lean decision model header', () => {
  const model = readFileSync(new URL('../../formal/RippleTrace/Model.lean', import.meta.url), 'utf8');
  const header = model.match(/^\/-!([\s\S]*?)-\//)?.[1];
  const version = header?.match(/\((ripple-rules\/[^)]+)\)/)?.[1];
  assert.ok(version, 'Missing ruleset version in the Model.lean header');
  assert.equal(RULESET_VERSION, version);
});

test('link chains and new metadata do not change the pre-upgrade demo hash', async () => {
  const nodes = DEMO_GRAPH.nodes.map((node) => ({
    ...node, status: 'Closed', labels: ['suspect'], owner: { accountId: 'changed' }, url: `https://example.org/${node.key}`,
  }));
  const result = await computeImpact('CR-1', createMemoryProvider({ ...DEMO_GRAPH, nodes }));
  assert.equal(result.fingerprint, '88a73227d604b9e75ec984183afe77280471986662fd7e606349f93f0ec2d4a2');
  const displayed = displayItems(result);
  const hazard = displayed.impacted.find((item) => item.key === 'HAZ-1');
  assert.deepEqual(hazard.trail, ['CR-1 changes SRS-1', 'SRS-1 implements RC-1', 'RC-1 mitigates HAZ-1']);
  assert.equal(hazard.trailUrls.at(-1), 'https://example.org/HAZ-1');
  assert.deepEqual(hazard.trailLabels, ['SRS-1', 'RC-1', 'HAZ-1']);
  assert.equal(hazard.path, undefined);
  assert.deepEqual(displayed.changed[0].trail, ['CR-1 changes SRS-1']);
});

test('the footer counts Graph results separately from PR-182 and PR-190 in the demo', async () => {
  const result = await computeImpact('CR-1', createMemoryProvider(DEMO_GRAPH));
  assert.deepEqual(result.impacted.filter((i) => i.type === 'pullRequest').map((i) => i.key).sort(), ['PR-182', 'PR-190']);
  result.stats = { workItemsRead: 14, ms: 7, teamworkGraph: { queries: 4, pullRequests: 0, pageOwners: 1, failed: 0 } };
  assert.match(provenance(result), /Teamwork Graph found 0 pull requests and 1 page owner \(4 queries\)\. These counts exclude Jira remote links\./);
  result.stats.teamworkGraph = { queries: 1, pullRequests: 1, pageOwners: 0, failed: 1 };
  assert.match(provenance(result), /1 pull request and 0 page owners \(1 query, 1 incomplete or failed\)/);
  assert.doesNotMatch(provenance({ ...result, stats: { workItemsRead: 1, ms: 3 } }), /Teamwork Graph/);
});

test('graph PRs and pages are named by title throughout the trace', async () => {
  const graph = {
    nodes: [
      { key: 'RQ-1', type: 'requirement' },
      { key: 'page:123', type: 'designPage', title: 'Design' },
      { key: 'pr:ari', type: 'pullRequest', title: 'Fix', source: 'teamwork-graph' },
    ],
    edges: [{ from: 'page:123', to: 'RQ-1', kind: 'documents' }, { from: 'pr:ari', to: 'RQ-1', kind: 'codes' }],
  };
  const { impacted } = displayItems(await computeImpact('RQ-1', createMemoryProvider(graph)));
  assert.deepEqual(impacted.map((i) => i.trail[0]), ['RQ-1 is implemented in code by Fix', 'RQ-1 is documented in page "Design"']);
  assert.deepEqual(impacted.map((i) => i.trailLabels[0]), ['Fix', 'page "Design"']);
  assert.equal(labelOf({ type: 'designPage' }), 'a design page');
  assert.equal(labelOf({ type: 'pullRequest', key: 'pr:ari' }), 'a pull request');
});
