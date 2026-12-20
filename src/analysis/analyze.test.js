import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Exercise the real provider, TWG client and validator with in-memory
// transports. The validator transport deliberately has no Graph method.
const fake = `export const route = String.raw;
export const user = {}, app = {};
export default { asUser: () => user, asApp: () => app };`;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@forge/api') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(fake) };
    return next(specifier, context);
  },
});
const { app, user } = await import('@forge/api');
const { analyzeIssue } = await import('./analyze.js');
const { withPlan } = await import('./plan-view.js');
const { changeRequests } = await import('./overview-live.js');
const { findProjectGaps } = await import('./gaps-live.js');
const { validateChangeClosure } = await import('../gate/check.js');
const { checkClosureGateAction } = await import('../rovo/actions.js');
const { formatAnalysis } = await import('../rovo/format.js');
const { recordBody } = await import('../plan/record.js');
hooks.deregister();

const issue = (id, name, links = [], assignee) => ({
  id, key: `AA-${id}`, fields: { issuetype: { name }, issuelinks: links, assignee },
});
const issues = [
  issue('1', 'Change Request', [{ type: { name: 'Changes' }, outwardIssue: { key: 'AA-2' } }]),
  issue('2', 'Requirement', [{ type: { name: 'Verifies' }, inwardIssue: { key: 'AA-3' } }]),
  issue('3', 'Test Case', [], { accountId: 'one', displayName: 'Pat' }),
];
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
const connection = (...nodes) => ({ edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: false } });
user.requestJira = app.requestJira = async (path, { body }) => {
  if (path.endsWith('fields=issuetype')) return reply(issues[0]);
  if (path.endsWith('/remotelink')) return reply([{ globalId: 'rippletrace:page:9', object: { title: 'Design' } }]);
  if (path.endsWith('/rippletrace.plan')) return reply({}, 404);
  const keys = JSON.parse(body).issueIdsOrKeys;
  return reply({ issues: issues.filter((i) => keys.includes(i.key)) });
};

test('Graph enrichment includes page owners and overlapping teams, skips entirely for the gate and survives failure', async (t) => {
  t.mock.method(console, 'info', () => {});
  const calls = [];
  const results = {
    jiraWorkItemLinkedExternalPullRequests: [],
    jiraWorkItemLinkedExternalDeployments: [
      { __typename: 'ExternalDeployment', id: 'd', state: 'SUCCESSFUL', environment: { type: 'PRODUCTION' } },
    ],
    atlassianUserInTeams: [{ __typename: 'AtlassianTeam', id: 't', displayName: 'QA' }],
    confluencePageOwners: [{ __typename: 'AtlassianUser', accountId: 'two', name: 'Jo' }],
  };
  user.requestTeamworkGraph = async (query, variables) => {
    const field = Object.keys(results).find((name) => query.includes(name));
    calls.push(variables.userId ?? variables.id);
    return reply({ data: { [field]: connection(...results[field]) } });
  };
  const result = await analyzeIssue('AA-1', '', 'cloud');
  assert.equal(result.teams.groups[0].items, 2);
  assert.match(result.deployment.warning, /1 successful/);
  assert.equal(result.stats.teamworkGraph.pageOwners, 1);
  assert.ok(calls.includes('ari:cloud:identity::user/two'));
  assert.ok(calls.includes('ari:cloud:jira:cloud:issue/1'));
  calls.length = 0;
  const offline = await analyzeIssue('AA-1', '');
  assert.equal(offline.fingerprint, result.fingerprint);
  const decision = await validateChangeClosure({ issue: { key: 'AA-1' } });
  assert.match(decision.errorMessage, /No re-verification plan/);
  assert.deepEqual(calls, []);

  user.requestTeamworkGraph = async () => { throw new Error('denied'); };
  const failed = await analyzeIssue('AA-1', '', 'cloud');
  assert.equal(failed.fingerprint, result.fingerprint);
  assert.match(failed.deployment.unavailable, /could not be read/);
  assert.equal(failed.teams.unavailable, 1);
  assert.equal(failed.stats.teamworkGraph.failed, failed.stats.teamworkGraph.queries);
});

test('an empty complete Graph page differs from a broken or truncated connection in the record', async () => {
  const responses = {
    confluencePageOwners: connection(),
    atlassianUserInTeams: connection(),
    jiraWorkItemLinkedExternalPullRequests: connection(),
    jiraWorkItemLinkedExternalDeployments: connection(),
  };
  user.requestTeamworkGraph = async () => reply({ data: responses });
  const snapshot = async () => recordBody(await analyzeIssue('AA-1', '', 'cloud'), { approvedAt: '2026-12-18' }, '');
  const body = await snapshot();
  assert.equal(body.match(/No linked deployments found in Teamwork Graph\./g).length, 1);
  assert.equal(body.match(/No team memberships found in Teamwork Graph\./g).length, 1);
  assert.equal(body.match(/outside the results visible here/g).length, 1);
  assert.doesNotMatch(body, /could not be read/);
  for (const partial of [connection(null), { edges: [] }, { edges: [], pageInfo: { hasNextPage: true } }]) {
    responses.atlassianUserInTeams = responses.jiraWorkItemLinkedExternalDeployments = partial;
    const incomplete = await snapshot();
    assert.match(incomplete, /Deployment information could not be read/);
    assert.match(incomplete, /Team memberships could not be read/);
    assert.doesNotMatch(incomplete, /found in Teamwork Graph\./);
  }
});

test('closure tool resolves an explicit or contextual key as a user without writes or Graph access', async (t) => {
  const jiraRead = user.requestJira;
  const calls = [];
  t.mock.method(user, 'requestJira', async (path, options) => {
    calls.push([path, options.method]);
    return jiraRead(path, options);
  });
  t.mock.method(app, 'requestJira', assert.fail);
  const preview = await checkClosureGateAction({ context: { jira: { issueKey: 'AA-1' } } });
  assert.equal(preview.ready, false);
  assert.match(preview.blockers[0], /No re-verification plan/);
  assert.equal((await checkClosureGateAction({ changeKey: 'AA-2' })).applicable, false);
  assert.match((await checkClosureGateAction({ changeKey: 'invalid!' })).error, /Tell me which change/);
  assert.ok(calls.every(([path, method]) => method === 'GET' || (method === 'POST' && path.endsWith('/bulkfetch'))));
  assert.equal(app.requestJira.mock.callCount(), 0);
});

test('page-owner enrichment preserves the changed control warning in analysis, Rovo and the record', async (t) => {
  const work = [
    issue('1', 'Change Request', ['AA-2', 'AA-3'].map((key) => ({ type: { name: 'Changes' }, outwardIssue: { key } }))),
    issue('2', 'Risk Control'),
    issue('3', 'Requirement'),
  ];
  t.mock.method(user, 'requestJira', async (path, { body }) => {
    if (path.endsWith('/remotelink')) return reply([{ globalId: 'rippletrace:page:9', object: { title: 'Design' } }]);
    return reply({ issues: work.filter((i) => JSON.parse(body).issueIdsOrKeys.includes(i.key)) });
  });
  user.requestTeamworkGraph = async () => reply({ data: {
    confluencePageOwners: connection({ __typename: 'AtlassianUser', name: 'Jo', accountId: 'jo' }),
    atlassianUserInTeams: connection(),
    jiraWorkItemLinkedExternalPullRequests: connection(),
    jiraWorkItemLinkedExternalDeployments: connection(),
  } });
  const analysis = await analyzeIssue('AA-1', '', 'cloud');
  assert.equal(analysis.stats.teamworkGraph.pageOwners, 1);
  assert.equal(analysis.summary.byAction.SAFETY.definite, 0);
  assert.equal(analysis.summary.safetyRelevant, true);
  const answer = formatAnalysis(analysis, null);
  assert.deepEqual(answer.changedRiskControls, ['AA-2']);
  assert.match(answer.summary, /Safety-relevant: yes/);
  assert.match(recordBody(analysis, { approvedAt: '2026-12-18' }, ''), /Safety-relevant · yes/);
});

test('project views request plan properties and fetch task status in bounded batches', async (t) => {
  const tasks = Array.from({ length: 101 }, (_, i) => ({ key: `AA-${i + 4}`, action: 'REVERIFY', itemKey: 'AA-3' }));
  const root = { ...issues[0], properties: { 'rippletrace.plan': { tasks } } };
  const testCase = { ...issues[2], fields: { ...issues[2].fields, labels: ['suspect'] } };
  const batches = [];
  t.mock.method(user, 'requestJira', async (path, { body }) => {
    if (path.endsWith('/project/AA')) {
      return reply({ issueTypes: [{ id: '11', name: 'Change Request' }, { id: '12', name: 'Test Case' }] });
    }
    const request = JSON.parse(body);
    if (path.endsWith('/search/jql')) {
      assert.deepEqual(request.properties, ['rippletrace.plan']);
      const ids = request.fields.includes('labels') ? '11, 12' : '11';
      assert.equal(request.jql, `project = "AA" AND issuetype in (${ids}) ORDER BY key ASC`);
      return reply({ issues: request.fields.includes('labels') ? [root, testCase] : [root] });
    }
    assert.ok(path.endsWith('/bulkfetch'));
    batches.push(request.issueIdsOrKeys.length);
    return reply({ issues: request.issueIdsOrKeys.map((key) => ({
      key, fields: { status: { statusCategory: { key: 'done' } } },
    })) });
  });
  const overview = await changeRequests('AA', 'https://example.org');
  assert.equal(overview.rows[0].done, 101);
  assert.equal(overview.truncated, false);
  const gaps = await findProjectGaps('AA', 'https://example.org');
  assert.deepEqual(gaps.suspectTests, []);
  assert.deepEqual(batches, [100, 1, 100, 1]);
});

test('the panel uses one task read for progress and closure and never guesses after a read failure', async (t) => {
  const analysis = await analyzeIssue('AA-1', '');
  const plan = { fingerprint: analysis.fingerprint, tasks: analysis.impacted.map((item, index) => ({
    key: `AA-${index + 10}`, itemKey: item.key,
  })) };
  const statusRead = t.mock.method(user, 'requestJira', async (path, { body }) => {
    assert.ok(path.endsWith('/bulkfetch'));
    const request = JSON.parse(body);
    assert.deepEqual(request.fields, ['status']);
    return reply({ issues: request.issueIdsOrKeys.map((key) => ({
      key, fields: { status: { name: 'Closed', statusCategory: { key: 'done' } } },
    })) });
  });
  assert.equal((await withPlan(analysis, null)).plan, null);
  const view = await withPlan(analysis, plan);
  assert.equal(statusRead.mock.callCount(), 1);
  assert.equal(view.gate.ready, true);
  assert.equal(view.taskStatuses['AA-10'].status, 'Closed');
  assert.equal(view.progress.done, view.gate.done);
  statusRead.mock.mockImplementation(async () => reply({}, 403));
  const unavailable = await withPlan(analysis, plan);
  assert.equal(unavailable.statusUnavailable, true);
  assert.equal(unavailable.gate, null);
  assert.equal(unavailable.plan, plan);
});
