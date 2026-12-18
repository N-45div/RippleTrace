import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deploymentContext, deploymentKeys, graphNotes, teamPreview, teamRollup } from './context.js';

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
    { key: 'AA-3', result: complete() },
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

test('failed and partial deployment reads never turn into an empty result', () => {
  for (const result of [{ ok: false, nodes: [] }, { ...complete(), complete: false }, complete({ __typename: 'Other' })]) {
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
  assert.equal(teams.unavailable, 3);
  assert.match(graphNotes({ teams }).teamNote, /Some team memberships could not be read/);
  const empty = teamRollup(owners, new Map([['one', complete()], ['two', { ok: false, nodes: [qa] }]]));
  assert.equal(empty.unavailable, 2);
});

test('the five busiest teams are shown with a count of the remaining visible teams', () => {
  const nodes = Array.from({ length: 20 }, (_, index) => ({
    id: String(index), __typename: 'AtlassianTeam', displayName: 'Team ' + String.fromCharCode(65 + index),
  }));
  const teams = teamRollup([{ accountId: 'one', items: 1 }, { accountId: 'two', items: 2 }], new Map([
    ['one', complete(...nodes)], ['two', complete(nodes[19])],
  ]));
  const { groups, more } = teamPreview(teams);
  assert.deepEqual(groups.map((g) => g.name), ['Team T', 'Team A', 'Team B', 'Team C', 'Team D']);
  assert.equal(more, 'and 15 more teams');
  assert.equal(teams.groups.length, 20);
  assert.equal(teamPreview({ groups: teams.groups.slice(0, 6) }).more, 'and 1 more team');
  assert.equal(teamPreview({ groups }).more, null);
  assert.deepEqual(teamPreview(), { groups: [], more: null });
});

test('empty Graph results share one visibility note and skipped or failed reads stay distinct', () => {
  const deployment = deploymentContext([{ key: 'AA-1', result: complete() }]);
  const owners = [{ accountId: 'one', items: 1 }];
  const teams = teamRollup(owners, new Map([['one', complete()]]));
  assert.equal(deployment.warning, null);
  assert.equal(deployment.unavailable, null);
  assert.equal(teams.unavailable, 0);
  assert.deepEqual(graphNotes({ deployment, teams }), {
    deploymentNote: 'No linked deployments found in Teamwork Graph.',
    teamNote: 'No team memberships found in Teamwork Graph.',
    visibility: 'Deployments and team memberships can exist outside the results visible here.',
  });
  assert.match(graphNotes({ deployment }).visibility, /may be deployed/);
  assert.match(graphNotes({ teams }).visibility, /may belong to teams/);
  assert.match(graphNotes({ teams: teamRollup([], new Map()) }).teamNote, /No known owners/);
  assert.match(graphNotes({ teams: teamRollup(owners, new Map()) }).teamNote, /could not be read/);
  assert.equal(graphNotes({}).visibility, null);
});
