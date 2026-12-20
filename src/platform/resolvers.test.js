import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { NODES } from '../demo/insulin-pump.js';
import { DEMO_LABEL, ISSUE_TYPES, LINK_TYPES } from '../jira/schema.js';
import { summaryFor } from '../setup/plan.js';

// Use the installed resolver to exercise the same invocation boundary as the
// panel. Node's native ESM loader needs the CommonJS default export unwrapped.
// Only the Forge transport is fake. There is no network or app identity here.
const resolverUrl = import.meta.resolve('@forge/resolver');
const modules = new Map([
  ['@forge/resolver', `import pkg from '${resolverUrl}'; export default pkg.default;`],
  ['@forge/api', 'export const route = String.raw, user = {}; export default { asUser: () => user };'],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (!modules.has(specifier)) return next(specifier, context);
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(modules.get(specifier)) };
  },
});
const { handler } = await import('../index.js');
const { user } = await import('@forge/api');
hooks.deregister();

/** Simulate a new space where Jira accepts a search by type name but only
 * returns the change request when the query uses the space's type ID.
 */
async function loadChangeRequests(projectKey, issueTypes) {
  const calls = [];
  const queries = [];
  user.requestJira = async (path, { method, body }) => {
    calls.push(`${method} ${path}`);
    if (path === '/rest/api/3/project/AUR') return Response.json({ issueTypes });
    if (path === '/rest/api/3/search/jql') {
      const { jql } = JSON.parse(body);
      queries.push(jql);
      const item = { key: 'AUR-2', fields: { summary: 'CR-1: Raise maximum single bolus' } };
      return Response.json({ issues: jql.includes('issuetype in (10011)') ? [item] : [] });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  const result = await handler({
    call: { functionKey: 'changeRequests', payload: { projectKey, siteUrl: 'https://example.atlassian.net' } },
    context: {},
  }, { principal: { accountId: 'person' } });
  return { result, calls, queries };
}

test('changeRequests searches by the numeric ID of Change request and returns the row', async () => {
  const { result, calls, queries } = await loadChangeRequests('AUR', [
    { id: '10011', name: 'Change request' },
    { id: '10012', name: 'Requirement' },
    { id: '10013x', name: 'Change Request' },
  ]);
  assert.deepEqual(queries, ['project = "AUR" AND issuetype in (10011) ORDER BY key ASC']);
  assert.deepEqual(calls, ['GET /rest/api/3/project/AUR', 'POST /rest/api/3/search/jql']);
  assert.equal(result.ok, true);
  assert.equal(result.total, 1);
  assert.equal(result.rows[0].key, 'AUR-2');
});

test('changeRequests skips search when the space has no Ripple Trace work types', async () => {
  const { result, calls } = await loadChangeRequests('AUR', [{ id: '10001', name: 'Bug' }]);
  assert.equal(result.ok, true);
  assert.equal(result.total, 0);
  assert.deepEqual(calls, ['GET /rest/api/3/project/AUR']);
});

test('changeRequests rejects an invalid project key before any request', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { result, calls } = await loadChangeRequests('AUR-2', []);
  assert.equal(result.ok, false);
  assert.match(result.error, /not a valid Jira project key/);
  assert.deepEqual(calls, []);
});

test('approval failures log only the issue key and the error message', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const answer = await handler({
    call: { functionKey: 'approvePlan', payload: { siteUrl: 'invalid', spaceKey: 'PRIVATE' } },
    context: { extension: { issue: { key: 'AA-1' } } },
  }, { principal: { accountId: 'person' } });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'The page did not send a valid site URL.');
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [[{ issueKey: 'AA-1', message: answer.error }]]);
});

// Let subsequent searches see newly created issues. Only the last two
// demo items are missing at the start, including on an interrupted setup.
function demoSite({ partial = false } = {}) {
  const items = NODES.filter((node) => ISSUE_TYPES[node.type]);
  const existing = items.slice(0, -2).map((node, index) => ({
    key: 'AA-' + (index + 1), fields: { summary: summaryFor(node), labels: [DEMO_LABEL] },
  }));
  const batches = [];
  const assignments = [];
  let nextId = 100;
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
  user.requestJira = async (path, { method, body }) => {
    if (path.endsWith('/project/AA')) return reply({ id: '1', key: 'AA', style: 'classic' });
    if (path.endsWith('/issuetype')) return reply(Object.values(ISSUE_TYPES).map(({ name }, i) => ({ name, id: String(i) })));
    if (path.endsWith('/search/jql')) return reply({ issues: existing });
    if (path.endsWith('/issue/bulk')) {
      const { issueUpdates } = JSON.parse(body);
      batches.push(issueUpdates);
      const failed = partial && batches.length === 1;
      const errors = failed ? [{ failedElementNumber: 0, elementErrors: { errorMessages: ['Missing field'] } }] : [];
      const successes = failed ? issueUpdates.slice(1) : issueUpdates;
      const issues = successes.map(({ fields }) => ({ key: 'AA-' + nextId++, fields }));
      existing.push(...issues);
      return reply({ issues, errors }, 201);
    }
    if (path.endsWith('/assignee')) {
      assignments.push({ method, path, data: JSON.parse(body) });
      return path.includes('/AA-100/') ? reply({}, 403) : new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  const setup = (accountId) => handler({
    call: { functionKey: 'setupStep', payload: { step: 'items', projectKey: 'AA', accountId: 'untrusted' } },
    context: {},
  }, { principal: { accountId } });
  return { setup, batches, assignments };
}

test('demo setup reports 1 change for a scheme update and 11 changes for a fresh site', async () => {
  const types = Object.values(ISSUE_TYPES).map(({ name }, i) => ({ name, id: String(i + 1) }));
  const scheme = { id: '7', name: 'Demo', isDefault: false };
  for (const fresh of [false, true]) {
    let nextId = 1;
    user.requestJira = async (path, { method }) => {
      if (method === 'POST') return Response.json({ id: String(nextId++) });
      if (method === 'PUT') return new Response(null, { status: 204 });
      if (path.endsWith('/project/AA')) return Response.json({ id: '1', key: 'AA' });
      if (path.endsWith('/issuetype')) return Response.json(fresh ? [] : types);
      if (path.includes('/issuetypescheme/project?')) return Response.json({ values: [{ issueTypeScheme: scheme }] });
      if (path.includes('/issuetypescheme/mapping?')) {
        const values = fresh ? [] : types.slice(1).map(({ id }) => ({ issueTypeId: id }));
        return Response.json({ values });
      }
      if (path.endsWith('/issueLinkType')) return Response.json({ issueLinkTypes: fresh ? [] : Object.values(LINK_TYPES) });
      throw new Error(`Unexpected request ${path}`);
    };
    const result = await handler({
      call: { functionKey: 'setupStep', payload: { step: 'schema', projectKey: 'AA' } },
      context: {},
    }, { principal: { accountId: 'runner' } });
    assert.equal(result.summary, fresh ? '11 changes' : '1 change');
    if (!fresh) assert.deepEqual(result.log, ['Added 1 work type to "Demo"']);
  }
});

test('demo setup tries only new keys as the signed-in person and tolerates denied assignment', async () => {
  const { setup, batches, assignments } = demoSite();
  const result = await setup('runner');
  assert.equal(result.ok, true);
  assert.equal(batches[0].length, 2);
  assert.ok(batches[0].every(({ fields }) => !fields.assignee));
  assert.deepEqual(assignments, ['AA-100', 'AA-101'].map((key) => ({
    method: 'PUT', path: `/rest/api/3/issue/${key}/assignee`, data: { accountId: 'runner' },
  })));
  assert.match(result.summary, /1 of 2 assigned to you/);
  assert.equal((await setup('another-runner')).summary, 'All work items exist');
  assert.equal(batches.length, 1);
  assert.equal(assignments.length, 2);
});

test('demo setup keeps Jira defaults when the signed-in account is unavailable', async () => {
  const { setup, assignments } = demoSite();
  const result = await setup();
  assert.equal(result.ok, true);
  assert.match(result.summary, /Jira defaults/);
  assert.deepEqual(assignments, []);
});

test('after partial demo creation the next runner only gets the item still missing', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { setup, assignments, batches } = demoSite({ partial: true });
  const first = await setup('first');
  assert.equal(first.ok, false);
  assert.match(first.error, /Missing field/);
  const retry = await setup('second');
  assert.equal(retry.ok, true);
  assert.match(retry.summary, /Created 1 work item · 1 of 1 assigned to you/);
  assert.deepEqual(batches[1], [batches[0][0]]);
  assert.deepEqual(assignments.map(({ path, data }) => [path, data.accountId]), [
    ['/rest/api/3/issue/AA-100/assignee', 'first'],
    ['/rest/api/3/issue/AA-101/assignee', 'second'],
  ]);
});

/** Open the panel on one work item and record every Confluence request. */
async function openPanel(typeName) {
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const item = { id: '1', key: 'AA-1', fields: { summary: 'Item', issuetype: { name: typeName }, issuelinks: [] } };
  const confluenceCalls = [];
  user.requestJira = async (path) => {
    if (path.endsWith('/bulkfetch')) return reply({ issues: [item] });
    if (path.endsWith('/remotelink')) return reply([]);
    if (path.endsWith('/rippletrace.plan')) return reply({}, 404);
    throw new Error(`Unexpected request ${path}`);
  };
  user.requestConfluence = async (path) => {
    confluenceCalls.push(path);
    return reply({ results: [{ id: '7', key: 'AADESIGN' }] });
  };
  const result = await handler({
    call: { functionKey: 'analyzeIssue', payload: { siteUrl: 'https://example.atlassian.net' } },
    context: { extension: { issue: { key: 'AA-1' } } },
  }, { principal: { accountId: 'person' } });
  return { result, confluenceCalls };
}

test('the panel looks for a Confluence destination only when the item can be analysed', async () => {
  const hazard = await openPanel('Hazard');
  assert.equal(hazard.result.ok, true);
  assert.equal(hazard.result.supported, false);
  assert.deepEqual(hazard.confluenceCalls, []);

  const requirement = await openPanel('Requirement');
  assert.equal(requirement.result.supported, true);
  assert.equal(requirement.result.destination.key, 'AADESIGN');
  assert.equal(requirement.confluenceCalls.length, 1);
});
