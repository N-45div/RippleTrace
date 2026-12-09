// The Jira provider must give exactly the same analysis as the in-memory one.
// We build a fake Jira from the demo graph (work items, issue links in Jira's
// own JSON shape, remote links for pages and PRs) and compare the results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJiraGraphProvider, remoteNodeOf } from './graph-provider.js';
import { createMemoryProvider } from '../engine/memory-provider.js';
import { computeImpact } from '../engine/impact.js';
import { findGaps } from '../engine/gaps.js';
import { ISSUE_TYPES, LINK_TYPES, REMOTE_LINK_KINDS } from './schema.js';
import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';
import { DEMO_GRAPH } from '../demo/insulin-pump.js';

/** A fake Jira holding the demo graph, plus the demo-key -> provider-key map. */
function fakeJira({ nodes, edges }) {
  const keyOf = new Map();
  const issues = new Map();
  const remoteLinks = new Map();

  nodes.forEach((node, i) => {
    if (ISSUE_TYPES[node.type]) {
      const key = `AUR-${i + 2}`;
      keyOf.set(node.key, key);
      issues.set(key, {
        id: String(10000 + i),
        key,
        fields: {
          summary: `${node.key}: ${node.title}`,
          issuetype: { name: ISSUE_TYPES[node.type].name },
          assignee: null,
          status: { name: 'Backlog' },
          issuelinks: [],
        },
      });
    } else if (node.type === T.DESIGN_PAGE) {
      keyOf.set(node.key, `page:${900 + i}`);
    } else {
      keyOf.set(node.key, node.key); // pull requests keep their key
    }
  });

  for (const edge of edges) {
    const from = keyOf.get(edge.from);
    const to = keyOf.get(edge.to);
    if (LINK_TYPES[edge.kind]) {
      const type = { name: LINK_TYPES[edge.kind].name };
      issues.get(from).fields.issuelinks.push({ type, outwardIssue: { key: to } });
      issues.get(to).fields.issuelinks.push({ type, inwardIssue: { key: from } });
    } else {
      const prefix = REMOTE_LINK_KINDS[edge.kind].globalIdPrefix;
      const id = edge.kind === E.DOCUMENTS ? from.slice('page:'.length) : from;
      const list = remoteLinks.get(to) ?? [];
      list.push({ globalId: `${prefix}${id}`, object: { url: `https://example.com/${id}`, title: edge.from } });
      remoteLinks.set(to, list);
    }
  }

  const calls = { fetchIssues: 0, fetchRemoteLinks: 0 };
  const provider = createJiraGraphProvider({
    siteUrl: 'https://example.atlassian.net',
    fetchIssues: async (keys) => {
      calls.fetchIssues += 1;
      return keys.map((k) => issues.get(k)).filter(Boolean);
    },
    fetchRemoteLinks: async (key) => {
      calls.fetchRemoteLinks += 1;
      return remoteLinks.get(key) ?? [];
    },
  });
  return { provider, keyOf, calls, issues };
}

// Compare analyses by what they decided, translated into provider keys.
const decisions = (result, map = (k) => k) =>
  [...result.changed, ...result.impacted]
    .map((i) => `${map(i.key)}|${i.action}|${i.conditional}|${i.via ? map(i.via) : ''}`)
    .sort();

for (const root of ['CR-1', 'SRS-5', 'RC-3', 'SRS-7']) {
  test(`Jira provider matches the in-memory analysis for ${root}`, async () => {
    const expected = await computeImpact(root, createMemoryProvider(DEMO_GRAPH));
    const { provider, keyOf } = fakeJira(DEMO_GRAPH);
    await provider.preload(keyOf.get(root), 5);
    const actual = await computeImpact(keyOf.get(root), provider);

    assert.deepEqual(decisions(actual), decisions(expected, (k) => keyOf.get(k)));
    assert.equal(actual.summary.total, expected.summary.total);
  });
}

test('preload fetches one bulk call per layer, then the analysis needs no more', async () => {
  const { provider, keyOf, calls } = fakeJira(DEMO_GRAPH);
  await provider.preload(keyOf.get('CR-1'), 5);
  const afterPreload = calls.fetchIssues;
  assert.ok(afterPreload <= 7, `expected at most 7 bulk calls, got ${afterPreload}`);

  await computeImpact(keyOf.get('CR-1'), provider);
  assert.equal(calls.fetchIssues, afterPreload, 'analysis ran entirely from the preloaded graph');
});

test('work items of other types are nodes without a Ripple Trace type', async () => {
  const provider = createJiraGraphProvider({
    fetchIssues: async () => [{ key: 'AUR-1', fields: { summary: 'A bug', issuetype: { name: 'Bug' }, issuelinks: [] } }],
    fetchRemoteLinks: async () => [],
  });
  const node = await provider.getNode('AUR-1');
  assert.equal(node.type, null);
  const result = await computeImpact('AUR-1', provider);
  assert.equal(result.summary.total, 0);
});

test('missing work items answer null instead of failing', async () => {
  const provider = createJiraGraphProvider({ fetchIssues: async () => [], fetchRemoteLinks: async () => [] });
  assert.equal(await provider.getNode('NOPE-1'), null);
  assert.deepEqual(await provider.getEdges('NOPE-1'), []);
});

test('remoteNodeOf understands our links and native Confluence page links', () => {
  assert.equal(remoteNodeOf({ globalId: 'rippletrace:page:123', object: { title: 'SDD' } }).node.key, 'page:123');
  assert.equal(remoteNodeOf({ globalId: 'rippletrace:pr:PR-182', object: {} }).node.type, T.PULL_REQUEST);
  const native = remoteNodeOf({ globalId: 'appId=abc&pageId=98765', application: { type: 'com.atlassian.confluence' }, object: {} });
  assert.equal(native.node.key, 'page:98765');
  assert.equal(native.kind, E.DOCUMENTS);
  assert.equal(remoteNodeOf({ globalId: 'https://example.com', object: {} }), null);
});

test('gaps found from ingested Jira data match the in-memory gaps', async () => {
  const expected = await findGaps(createMemoryProvider(DEMO_GRAPH));

  // Simulate a project search: ingest every work item, never fetch.
  const { keyOf, issues } = fakeJira(DEMO_GRAPH);
  const provider = createJiraGraphProvider({
    fetchIssues: async () => {
      throw new Error('ingested data must not trigger fetches');
    },
    fetchRemoteLinks: async () => [],
  });
  provider.ingest([...issues.values()]);

  const actual = await findGaps(provider);
  assert.deepEqual(
    actual.map((g) => `${g.key}:${g.gap}`).sort(),
    expected.map((g) => `${keyOf.get(g.key)}:${g.gap}`).sort()
  );
  assert.equal((await provider.listNodes()).length, 36);
});

test('Teamwork Graph pull requests join the ripple as code reviews, with their author', async () => {
  const { keyOf, issues } = fakeJira(DEMO_GRAPH);
  const srs1 = keyOf.get('SRS-1');
  const provider = createJiraGraphProvider({
    fetchIssues: async (keys) => keys.map((k) => issues.get(k)).filter(Boolean),
    fetchRemoteLinks: async () => [],
    fetchLinkedPullRequests: async ({ key, id }) => {
      assert.ok(id, 'the numeric issue id is passed for the ARI');
      return key === srs1
        ? [{ id: 'ari:pr/1', displayId: '42', title: 'Raise bolus cap', url: 'https://github.com/x/y/pull/42', status: 'OPEN', author: { name: 'Sam Okafor', accountId: 'acc-sam' } }]
        : [];
    },
  });
  await provider.preload(keyOf.get('CR-1'), 5);
  const result = await computeImpact(keyOf.get('CR-1'), provider);
  const pr = result.impacted.find((i) => i.key === 'pr:ari:pr/1');
  assert.ok(pr, 'the PR is in the ripple');
  assert.equal(pr.action, 'CODE_REVIEW');
  assert.equal(pr.title, '#42 Raise bolus cap');
  assert.equal(pr.owner.accountId, 'acc-sam');
  assert.ok(result.summary.owners.some((o) => o.accountId === 'acc-sam'));
});

test('page owners from Teamwork Graph fill in design page owners', async () => {
  const { provider, keyOf } = fakeJira(DEMO_GRAPH);
  await provider.preload(keyOf.get('CR-1'), 5);
  const asked = [];
  const enriched = await provider.enrichPageOwners(async (pageId) => {
    asked.push(pageId);
    return [{ accountId: `owner-${pageId}`, name: 'Priya Raman' }];
  });
  assert.ok(enriched > 0);
  assert.ok(asked.every((id) => /^\d+$/.test(id)), 'only numeric page ids are queried');
  const result = await computeImpact(keyOf.get('CR-1'), provider);
  const page = result.impacted.find((i) => i.type === 'designPage');
  assert.equal(page.owner.displayName, 'Priya Raman');
  assert.equal(page.owner.source, 'teamwork-graph');
});
