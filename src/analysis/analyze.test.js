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
const { validateChangeClosure } = await import('../gate/check.js');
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
    return reply({ data: { [field]: { edges: results[field].map((node) => ({ node })) } } });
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
