import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node runs this test file in its own process. Substitute only the Forge
// transport before loading the real approval, REST and analysis modules.
// There is deliberately no asApp or network implementation in the fake.
const fake = 'export const route = String.raw; export const user = {}; export default { asUser: () => user };';
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@forge/api') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(fake) };
    return next(specifier, context);
  },
});
const { user } = await import('@forge/api');
const { approvePlan } = await import('./approve.js');
hooks.deregister();

const reply = (value, status = 200) => new Response(JSON.stringify(value), { status });

test('a missing pending task blocks only while Jira still lists it as a current child', async (t) => {
  t.mock.method(console, 'info', () => {});
  const parent = {
    key: 'AA-1',
    fields: {
      issuetype: { name: 'Requirement' }, subtasks: [{ key: 'AA-10' }],
      issuelinks: [{ type: { name: 'Verifies' }, inwardIssue: { key: 'AA-2' } }],
    },
    properties: { 'rippletrace.pending': { keys: ['AA-10'] } },
  };
  const work = [parent, { key: 'AA-2', fields: { issuetype: { name: 'Test Case' } } }];
  const created = [];
  user.requestJira = async (path, { method, body }) => {
    const data = body && JSON.parse(body);
    if (path.endsWith('/project/AA')) return reply({ id: '1', issueTypes: [{ id: '2', subtask: true }] });
    if (path.endsWith('/remotelink')) return reply([]);
    if (path.includes('?fields=subtasks')) return reply(parent);
    if (path.endsWith('/properties/rippletrace.plan')) return method === 'GET' ? reply({}, 404) : reply({});
    if (path.endsWith('/bulkfetch')) {
      // No issue or error entry is returned for AA-10 in either case.
      return reply({ issues: work.filter((issue) => data.issueIdsOrKeys.includes(issue.key)) });
    }
    if (path.endsWith('/issue/bulk')) {
      created.push(...data.issueUpdates);
      return reply({ issues: [{ key: 'AA-11' }] }, 201);
    }
    if (path.endsWith('/issueLink') || path.endsWith('/issue/AA-2')) return reply({});
    throw new Error(`Unexpected request ${path}`);
  };
  user.requestConfluence = async () => reply({ results: [] });
  const retry = () => approvePlan('AA-1', 'https://example.org', 'reviewer');
  await assert.rejects(retry(), /existing sub-tasks could not be checked/);
  assert.equal(created.length, 0);

  // Deleting the child removes it from Jira's current list, but the
  // checkpoint from the earlier partial approval still has its key.
  parent.fields.subtasks = [];
  const { plan } = await retry();
  assert.equal(created.length, 1);
  assert.deepEqual(plan.tasks.map(({ key, itemKey }) => [key, itemKey]), [['AA-11', 'AA-2']]);
});

test('retry reuses partial Jira successes, retains the default assignee and publishes only to the confirmed space', async (t) => {
  t.mock.method(console, 'info', () => {});
  const issue = (key, name, extra = {}) => ({ key, fields: { issuetype: { name }, summary: key, ...extra } });
  const tests = ['AA-2', 'AA-3'].map((key) => issue(key, 'Test Case', { assignee: { accountId: 'owner' } }));
  const root = issue('AA-1', 'Requirement', {
    reporter: { accountId: 'me' },
    issuelinks: tests.map(({ key }) => ({ type: { name: 'Verifies' }, inwardIssue: { key } })),
  });
  const children = [];
  let plan, pending, page;
  const assignments = [];
  const labels = [];
  let statusReads = 0;
  user.requestJira = async (path, { method, body }) => {
    const data = body && JSON.parse(body);
    if (path.endsWith('/project/AA')) return reply({ id: '10', issueTypes: [{ id: '7', subtask: true }] });
    if (path.endsWith('/remotelink')) return reply([]);
    if (path.includes('?fields=subtasks')) return reply({ fields: { subtasks: [] }, properties: { 'rippletrace.pending': pending } });
    if (path.endsWith('/properties/rippletrace.pending')) {
      pending = data;
      return reply({});
    }
    if (path.endsWith('/properties/rippletrace.plan')) {
      if (method === 'PUT') plan = data;
      return plan ? reply({ value: plan }) : reply({}, 404);
    }
    if (path.endsWith('/bulkfetch')) {
      if (data.fields.length === 1 && data.fields[0] === 'status') {
        statusReads += 1;
        return reply({ issues: children.map(({ key }) => ({ key, fields: { status: { name: 'Waiting' } } })) });
      }
      return reply({ issues: [root, ...tests, ...children].filter((i) => data.issueIdsOrKeys.includes(i.key)) });
    }
    if (path.endsWith('/issue/bulk')) {
      const first = !children.length;
      const update = data.issueUpdates.at(-1);
      assert.equal(update.fields.assignee, undefined);
      const child = { key: `AA-${10 + children.length}`, fields: { parent: update.fields.parent },
        properties: Object.fromEntries(update.properties.map((p) => [p.key, p.value])) };
      children.push(child);
      return reply({ issues: [child], errors: first ? [{ failedElementNumber: 0 }] : [] }, 201);
    }
    if (path.endsWith('/assignee')) {
      assignments.push(data);
      return reply({}, 400);
    }
    if (path.endsWith('/issueLink')) return reply({});
    if (method === 'PUT' && data.update) {
      labels.push(data.update);
      return reply({}, 403);
    }
    throw new Error(`Unexpected Jira request ${path}`);
  };
  user.requestConfluence = async (path, { method, body }) => {
    if (path.includes('spaces?keys=')) return reply({ results: [] });
    if (path.includes('spaces?status=')) return reply({ results: [{ key: 'TEAM', id: '25' }] });
    if (path.endsWith('/operations')) return reply({ operations: [{ operation: 'create', targetType: 'page' }] });
    if (method === 'GET') return reply({ results: [] });
    page = JSON.parse(body);
    return reply({ id: '99' }, 201);
  };
  const approve = (space) => approvePlan(root.key, 'https://example.org', 'me', undefined, space);
  await assert.rejects(approve('TEAM'), /created 1 of 2/);
  assert.equal(plan, undefined);
  assert.deepEqual(pending.keys, ['AA-10']);
  const approved = await approve('OLD');
  assert.equal(statusReads, 1);
  assert.equal(approved.taskStatuses['AA-10'].status, 'Waiting');
  assert.equal(approved.progress.total, 2);
  assert.equal(approved.gate, null);
  assert.equal(approved.planMatches, true);
  assert.equal(approved.impacted.length, 2);
  assert.equal(plan.independentReviewer, false);
  assert.deepEqual(plan.tasks.map((task) => task.itemKey), ['AA-3', 'AA-2']);
  assert.equal(plan.warnings.length, 2);
  assert.equal(page, undefined);
  assert.match(plan.recordError, /space changed/);
  await approve('TEAM');
  assert.equal(plan.record.spaceKey, 'TEAM');
  assert.equal(plan.record.fallback, true);
  assert.equal(plan.recordError, undefined);
  assert.equal(page.spaceId, '25');
  assert.match(page.body.value, /The approver is also the reporter/);
  assert.doesNotMatch(page.body.value, /independentReviewer/);
  assert.equal((await approve('TEAM')).created, false);
  assert.equal(children.length, 2);
  assert.deepEqual(assignments, Array(2).fill({ accountId: 'owner' }));
  assert.deepEqual(labels, Array(2).fill({ labels: [{ add: 'suspect' }] }));
});
