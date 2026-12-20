// The demo setup, as four short steps the UI runs one after another.
//
// Each step gets its own 25-second resolver budget. Re-running setup fills in
// missing data and refreshes remote links. Each step returns { summary, log }.
//
//   1. schema  - work types, link types, and the project's work type scheme
//   2. items   - bulk create the demo work items, then try assigning new ones
//   3. links   - the 38 Jira issue links between them
//   4. docs    - Confluence design pages, plus remote links for pages and PRs
import { route } from '@forge/api';
import { jira, confluence, mapLimit } from '../platform/rest.js';
import { siteOrigin } from '../platform/site.js';
import { assertProjectKey, searchIssues } from '../jira/search.js';
import { NODES, EDGES } from '../demo/insulin-pump.js';
import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';
import { countLabel } from '../engine/display.js';
import {
  ISSUE_TYPES,
  LINK_TYPES,
  REMOTE_LINK_KINDS,
  edgeKindOfLinkType,
  designSpaceKey,
} from '../jira/schema.js';
import {
  planIssueTypes,
  planLinkTypes,
  indexDemoIssues,
  planItems,
  issueFieldsFor,
  existingLinkSet,
  planLinks,
  designPageBody,
} from './plan.js';

export const STEPS = Object.freeze(['schema', 'items', 'links', 'docs']);

// Calls in flight at once for steps that make many small requests.
const CONCURRENCY = 5;

/** Read the target project and refuse team-managed ones (their work types are per project). */
async function getProject(projectKey) {
  assertProjectKey(projectKey);
  const project = await jira('Read project', route`/rest/api/3/project/${projectKey}`);
  if (project.style === 'next-gen') {
    throw new Error(`${project.key} is a team-managed space. Ripple Trace setup needs a company-managed space.`);
  }
  return project;
}

/** Every work item in the project, with the requested fields. */
const searchProject = (projectKey, fields) =>
  searchIssues(`project = "${assertProjectKey(projectKey)}" ORDER BY key ASC`, fields);

/** Jira key for each demo key that already exists as a labelled work item. */
function jiraKeysByDemoKey(issues) {
  return new Map([...indexDemoIssues(issues)].map(([demoKey, issue]) => [demoKey, issue.key]));
}

// Demo keys that should exist as Jira work items (pages and PRs do not).
const DEMO_WORK_ITEMS = NODES.filter((node) => ISSUE_TYPES[node.type]).map((node) => node.key);

// How long to wait for Jira search to catch up with newly created items.
const SEARCH_ATTEMPTS = 6;
const SEARCH_PAUSE_MS = 2000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Every work item in the project, once all demo items are searchable.
 *
 * Jira search is eventually consistent: items created a few seconds ago by
 * the "items" step may not be found yet. Linking from an incomplete list
 * silently skipped links in the first live run, so we wait (up to ~10 s,
 * well inside the 25 s limit) and fail loudly if items are still missing.
 */
async function searchDemoItems(projectKey, fields) {
  for (let attempt = 1; ; attempt += 1) {
    const issues = await searchProject(projectKey, fields);
    const found = indexDemoIssues(issues);
    const missing = DEMO_WORK_ITEMS.filter((key) => !found.has(key));
    if (!missing.length) return issues;
    if (attempt >= SEARCH_ATTEMPTS) {
      throw new Error(
        `Jira search does not show ${missing.length} demo work item(s) yet (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', ...' : ''}). ` +
          'Jira may still be indexing them: wait a minute and run the setup again (it only adds what is missing). ' +
          'If this persists, run the "items" step again first.'
      );
    }
    await sleep(SEARCH_PAUSE_MS);
  }
}

// ---------------------------------------------------------------- step 1

async function stepSchema({ projectKey }) {
  const project = await getProject(projectKey);
  const log = [];

  // Work types: create the missing ones (site-wide, so this needs Jira admin).
  const types = planIssueTypes(await jira('List work types', route`/rest/api/3/issuetype`));
  for (const nodeType of types.missing) {
    const def = ISSUE_TYPES[nodeType];
    const created = await jira(`Create work type "${def.name}"`, route`/rest/api/3/issuetype`, {
      method: 'POST',
      body: { name: def.name, description: def.description, hierarchyLevel: 0 },
    });
    types.ids[nodeType] = created.id;
    log.push(`Created work type ${def.name}`);
  }

  // Make sure the project's work type scheme offers them. The site's default
  // scheme always contains every type, so only a custom scheme needs updating.
  const schemes = await jira(
    'Read work type scheme',
    route`/rest/api/3/issuetypescheme/project?projectId=${project.id}`
  );
  const scheme = schemes.values?.[0]?.issueTypeScheme;
  if (scheme && !scheme.isDefault) {
    const mapping = await jira(
      'Read work types in scheme',
      route`/rest/api/3/issuetypescheme/mapping?issueTypeSchemeId=${scheme.id}&maxResults=100`
    );
    const inScheme = new Set((mapping.values ?? []).map((v) => String(v.issueTypeId)));
    const add = Object.values(types.ids).map(String).filter((id) => !inScheme.has(id));
    if (add.length) {
      await jira('Add work types to scheme', route`/rest/api/3/issuetypescheme/${scheme.id}/issuetype`, {
        method: 'PUT',
        body: { issueTypeIds: add },
      });
      log.push(`Added ${countLabel(add.length, 'work type')} to "${scheme.name}"`);
    }
  }

  // Link types: create missing ones, but never repurpose a same-named type.
  const linkTypes = planLinkTypes((await jira('List link types', route`/rest/api/3/issueLinkType`)).issueLinkTypes);
  if (linkTypes.conflicts.length) {
    throw new Error(`Link type name already used with a different meaning: ${linkTypes.conflicts.join('; ')}.`);
  }
  for (const kind of linkTypes.missing) {
    const def = LINK_TYPES[kind];
    await jira(`Create link type "${def.name}"`, route`/rest/api/3/issueLinkType`, {
      method: 'POST',
      body: { name: def.name, outward: def.outward, inward: def.inward },
    });
    log.push(`Created link type ${def.name} (${def.outward} / ${def.inward})`);
  }

  return { summary: log.length ? countLabel(log.length, 'change') : 'Already set up', log };
}

// ---------------------------------------------------------------- step 2

/** Jira can allow creation but deny assignment. Create with project defaults
 * first, then try the signed-in account only for keys Jira just returned.
 * An assignment failure leaves that item's default in place. Never replay
 * these writes for existing issues, even if setup is run by someone else.
 */
async function assignNewDemoItems(keys, accountId) {
  if (!accountId) return 'Kept Jira defaults because your account was unavailable';
  const assigned = await mapLimit(keys, CONCURRENCY, async (key) => {
    try {
      await jira('Assign demo work item', route`/rest/api/3/issue/${key}/assignee`, {
        method: 'PUT', body: { accountId },
      });
      return true;
    } catch {
      return false;
    }
  });
  return `${assigned.filter(Boolean).length} of ${keys.length} assigned to you`;
}

/** Even partial bulk responses contain real created issues. Assign those
 * successes before reporting creation errors so retries can skip them.
 */
async function stepItems({ projectKey, accountId }) {
  const project = await getProject(projectKey);
  const [workTypes, existing] = await Promise.all([
    jira('List work types', route`/rest/api/3/issuetype`),
    searchProject(project.key, ['summary', 'labels']),
  ]);
  const types = planIssueTypes(workTypes);
  if (types.missing.length) throw new Error('Work types are missing: run the "schema" step first.');

  const todo = planItems(NODES, indexDemoIssues(existing));
  if (!todo.length) return { summary: 'All work items exist', log: [] };
  const created = [];
  const errors = [];
  // The bulk endpoint takes up to 50 items per call.
  for (let i = 0; i < todo.length; i += 50) {
    const chunk = todo.slice(i, i + 50);
    const res = await jira('Create work items', route`/rest/api/3/issue/bulk`, {
      method: 'POST',
      body: { issueUpdates: chunk.map((node) => ({ fields: issueFieldsFor(node, project.id, types.ids) })) },
    });
    for (const failure of res.errors ?? []) {
      const node = chunk[failure.failedElementNumber];
      const why = Object.values(failure.elementErrors?.errors ?? {}).concat(failure.elementErrors?.errorMessages ?? []);
      errors.push(`Could not create ${node?.key ?? '?'}: ${why.join('; ') || 'unknown error'}`);
    }
    for (const issue of res.issues ?? []) if (issue.key) created.push(issue.key);
  }
  const log = [`Created ${countLabel(created.length, 'work item')}`];
  if (created.length) log.push(await assignNewDemoItems(created, accountId));
  if (errors.length) throw new Error([...errors, ...log].join('\n'));
  return { summary: log.join(' · '), log };
}

// ---------------------------------------------------------------- step 3

async function stepLinks({ projectKey }) {
  const project = await getProject(projectKey);
  const issues = await searchDemoItems(project.key, ['summary', 'labels', 'issuelinks']);
  const keys = jiraKeysByDemoKey(issues);
  const todo = planLinks(EDGES, keys, existingLinkSet(issues, edgeKindOfLinkType));
  // The demo change request's real Jira key (e.g. AUR-2), so the setup page
  // can send people straight to it instead of making them search for "CR-1".
  const changeRequestKey = keys.get('CR-1') ?? null;
  if (!todo.length) return { summary: 'All links exist', log: [], changeRequestKey };

  // The create-link API names its two ends "inwardIssue" and "outwardIssue",
  // and which one reads the outward phrase is easy to get backwards. So we
  // create the first link, read it back, and fix the orientation if needed.
  let flipped = false;
  const create = (link) =>
    jira(`Link ${link.from} ${LINK_TYPES[link.kind].outward} ${link.to}`, route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: {
        type: { name: LINK_TYPES[link.kind].name },
        inwardIssue: { key: flipped ? link.to : link.from },
        outwardIssue: { key: flipped ? link.from : link.to },
      },
    });

  const [first, ...rest] = todo;
  await create(first);
  const check = await jira('Read back link', route`/rest/api/3/issue/${first.from}?fields=issuelinks`);
  const made = (check.fields?.issuelinks ?? []).find(
    (l) => l.type?.name === LINK_TYPES[first.kind].name && (l.outwardIssue?.key === first.to || l.inwardIssue?.key === first.to)
  );
  if (made && made.outwardIssue?.key !== first.to) {
    await jira('Remove reversed link', route`/rest/api/3/issueLink/${made.id}`, { method: 'DELETE' });
    flipped = true;
    await create(first);
  }

  await mapLimit(rest, CONCURRENCY, create);
  return { summary: `Created ${countLabel(todo.length, 'link')}`, log: [`Link orientation: ${flipped ? 'flipped' : 'as sent'}`], changeRequestKey };
}

// ---------------------------------------------------------------- step 4

/** The project's design space, created on first use. */
async function ensureDesignSpace(project) {
  const key = designSpaceKey(project.key);
  const find = async () => (await confluence('Find design space', route`/wiki/api/v2/spaces?keys=${key}`)).results?.[0];
  let space = await find();
  if (!space) {
    await confluence('Create design space', route`/wiki/rest/api/space`, {
      method: 'POST',
      body: {
        key,
        name: `${project.name} Design`,
        description: { plain: { value: 'Design documents (Ripple Trace demo data).', representation: 'plain' } },
      },
    });
    space = await find();
    if (!space) throw new Error(`Design space ${key} was created but cannot be read back yet. Run this step again.`);
  }
  return space;
}

async function stepDocs({ projectKey, siteUrl }) {
  const site = siteOrigin(siteUrl);
  const project = await getProject(projectKey);
  const keys = jiraKeysByDemoKey(await searchDemoItems(project.key, ['summary', 'labels']));
  const space = await ensureDesignSpace(project);
  const titleOf = new Map(NODES.map((n) => [n.key, n.title]));
  const log = [];

  // Design pages: find by title in the space, or create.
  const pages = new Map(); // demo key -> { id, title, url }
  for (const node of NODES.filter((n) => n.type === T.DESIGN_PAGE)) {
    const found = (
      await confluence('Find design page', route`/wiki/api/v2/pages?space-id=${space.id}&title=${node.title}`)
    ).results?.[0];
    let page = found;
    if (!page) {
      const documented = EDGES.filter((e) => e.kind === E.DOCUMENTS && e.from === node.key).map((e) => ({
        demoKey: e.to,
        title: titleOf.get(e.to),
        jiraKey: keys.get(e.to),
      }));
      page = await confluence(`Create page "${node.title}"`, route`/wiki/api/v2/pages`, {
        method: 'POST',
        body: {
          spaceId: space.id,
          status: 'current',
          title: node.title,
          body: { representation: 'storage', value: designPageBody(node, documented, site) },
        },
      });
      log.push(`Created page ${node.title}`);
    }
    pages.set(node.key, { id: page.id, title: node.title, url: `${site}/wiki${page._links?.webui ?? ''}` });
  }

  // Remote links on requirements: "is documented in" a page, and
  // "is implemented in code by" a pull request. Posting with the same
  // globalId updates the existing link, so this is safe to repeat.
  const remote = [];
  for (const edge of EDGES) {
    const issueKey = keys.get(edge.to);
    if (!issueKey) continue;
    if (edge.kind === E.DOCUMENTS && pages.has(edge.from)) {
      const page = pages.get(edge.from);
      remote.push({
        issueKey,
        globalId: `${REMOTE_LINK_KINDS.documents.globalIdPrefix}${page.id}`,
        relationship: REMOTE_LINK_KINDS.documents.relationship,
        object: { url: page.url, title: page.title },
      });
    }
    if (edge.kind === E.CODES) {
      // Demo pull requests point at a placeholder host; real ones come from
      // the linked dev tool through Teamwork Graph.
      const number = edge.from.replace(/^PR-/, '');
      remote.push({
        issueKey,
        globalId: `${REMOTE_LINK_KINDS.codes.globalIdPrefix}${edge.from}`,
        relationship: REMOTE_LINK_KINDS.codes.relationship,
        object: {
          url: `https://git.example.com/aurora/pump-firmware/pull/${number}`,
          title: `${edge.from}: ${titleOf.get(edge.from)}`,
        },
      });
    }
  }
  await mapLimit(remote, CONCURRENCY, (link) =>
    jira(`Add remote link on ${link.issueKey}`, route`/rest/api/3/issue/${link.issueKey}/remotelink`, {
      method: 'POST',
      body: { globalId: link.globalId, relationship: link.relationship, object: link.object },
    })
  );
  log.push(`Linked ${remote.length} pages and pull requests to requirements`);

  return { summary: `Space ${space.key}: ${countLabel(pages.size, 'page')}, ${countLabel(remote.length, 'remote link')}`, log };
}

// ---------------------------------------------------------------- entry

const HANDLERS = { schema: stepSchema, items: stepItems, links: stepLinks, docs: stepDocs };

/** Run one setup step. Answers { ok, summary, log } or { ok: false, error }. */
export async function runSetupStep({ step, projectKey, siteUrl, accountId }) {
  const handler = HANDLERS[step];
  if (!handler) return { ok: false, error: `Unknown setup step "${step}".` };
  try {
    return { ok: true, ...(await handler({ projectKey, siteUrl, accountId })) };
  } catch (error) {
    console.error(`setup step ${step} failed`, error);
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** Company-managed projects the user can see, for the setup page's picker. */
export async function listSetupProjects() {
  const page = await jira('List projects', route`/rest/api/3/project/search?maxResults=50&orderBy=key`);
  return (page.values ?? [])
    .filter((p) => p.style !== 'next-gen')
    .map((p) => ({ key: p.key, name: p.name }));
}
