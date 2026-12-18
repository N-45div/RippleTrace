import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deploymentContext, deploymentKeys, teamRollup } from './context.js';

const complete = (...nodes) => ({ ok: true, complete: true, nodes });
const deployment = (id, state, type = 'PRODUCTION') => ({
  __typename: 'ExternalDeployment', id, displayName: `Release ${id}`, state,
  environment: { type, displayName: 'East' },
});

test('deployment inputs are unique Jira roots, changed items and definite requirements or controls', () => {
  const root = { key: 'REQ-1' };
  assert.deepEqual(deploymentKeys({ root, changed: [root], impacted: [
    { key: 'REQ-2', type: 'requirement' }, { key: 'RC-1', type: 'riskControl' },
    { key: 'TC-1', type: 'testCase' }, { key: 'REQ-3', type: 'requirement', conditional: true },
  ] }), ['REQ-1', 'REQ-2', 'RC-1']);
});

test('production activity is deduplicated with links to each affected key', () => {
  const release = deployment('1', 'SUCCESSFUL');
  const context = deploymentContext([
    { key: 'AA-1', result: complete(release, release, deployment('2', 'IN_PROGRESS')) },
    { key: 'AA-2', result: complete(release) },
  ]);
  assert.match(context.warning, /1 successful, 1 in progress/);
  assert.equal(context.unavailable, null);
  assert.deepEqual(context.deployments[0].keys, ['AA-1', 'AA-2']);
  assert.equal(context.deployments.length, 2);
  assert.match(deploymentContext([{ key: 'AA-1', result: complete(deployment('1', 'IN_PROGRESS')) }]).warning, /0 successful/);
});

test('other states and non-production successes do not establish a live production release', () => {
  const context = deploymentContext([{ key: 'AA-1', result: complete(
    ...['CANCELLED', 'FAILED', 'PENDING', 'ROLLED_BACK', 'UNKNOWN'].map((state) => deployment(state, state)),
    ...['DEVELOPMENT', 'STAGING', 'TESTING', 'UNMAPPED'].map((type) => deployment(type, 'SUCCESSFUL', type)),
  ) }]);
  assert.equal(context.warning, null);
  assert.match(context.unavailable, /Some deployment information could not be read/);
});

test('unavailable, empty and partial deployment data never turn into a negative deployment claim', () => {
  for (const result of [{ ok: false, nodes: [] }, complete(), complete({ __typename: 'Other' })]) {
    assert.match(deploymentContext([{ key: 'AA-1', result }]).unavailable, /could not be read/);
  }
  const partial = { ...complete({ __typename: 'ExternalDeployment', id: '123' }), complete: false };
  const context = deploymentContext([{ key: 'AA-1', result: partial }]);
  assert.match(context.unavailable, /could not be read/);
  assert.equal(context.deployments[0].name, 'Deployment');
  assert.equal(context.deployments[0].state, 'UNKNOWN');
});

test('teams are deduplicated per owner and sorted by workload, then by name', () => {
  const qa = { __typename: 'AtlassianTeam', id: '1', displayName: 'QA' };
  const ops = { ...qa, id: '2', displayName: 'Ops' };
  const dev = { ...qa, id: '3', displayName: 'Dev' };
  const owners = [{ accountId: 'one', items: 3 }, { accountId: 'two', items: 2 }, { items: 1 }];
  const teams = teamRollup(owners, new Map([
    ['one', complete(ops, qa, qa, dev, {}, { __typename: 'AtlassianTeam' }, { ...qa, displayName: '' })],
    ['two', { ...complete(qa), complete: false }],
  ]));
  assert.deepEqual(teams.groups.map((team) => [team.name, team.items]), [['QA', 5], ['Dev', 3], ['Ops', 3]]);
  assert.deepEqual(teams.groups[0].owners, ['one', 'two']);
  assert.equal(teams.unavailable, 2);
  const empty = teamRollup(owners, new Map([['one', complete()], ['two', { ok: false, nodes: [qa] }]]));
  assert.equal(empty.unavailable, 3);
});
