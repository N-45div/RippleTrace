// The demo setup, as four short steps the UI runs one after another.
//
// Each step finishes well inside the 25-second limit for UI-invoked functions,
// is idempotent (re-running it only fills in what is missing) and returns
// { summary, log } for the setup page to show.
//
//   1. schema  - work types, link types, and the project's work type scheme
//   2. items   - the 36 demo work items (one bulk call)
//   3. links   - the 38 Jira issue links between them
//   4. docs    - Confluence design pages, plus remote links for pages and PRs
import { route } from '@forge/api';
import { jira, confluence, mapLimit } from '../platform/rest.js';
import { NODES, EDGES } from '../demo/insulin-pump.js';
import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';
import {
  ISSUE_TYPES,
  LINK_TYPES,
  REMOTE_LINK_KINDS,
  EDGE_KIND_BY_LINK_TYPE,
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

// Jira project keys: uppercase letter, then letters, digits or underscores.
// Checked before the key is used in JQL, so it cannot inject query text.
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;

// Calls in flight at once for steps that make many small requests.
const CONCURRENCY = 5;

/** Read the target project and refuse team-managed ones (their work types are per project). */
async function getProject(projectKey) {
  if (!PROJECT_KEY.test(projectKey ?? '')) throw new Error(`"${projectKey}" is not a valid Jira project key.`);
  const project = await jira('Read project', route`/rest/api/3/project/${projectKey}`);
  if (project.style === 'next-gen') {
    throw new Error(`${project.key} is a team-managed space. Ripple Trace setup needs a company-managed space.`);
  }
  return project;
}

/** Every work item in the project, with the requested fields (follows pagination). */
async function searchProject(projectKey, fields) {
  const issues = [];
  let nextPageToken;
  do {
    const page = await jira('Search work items', route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql: `project = "${projectKey}" ORDER BY key ASC`, fields, maxResults: 100, nextPageToken },
    });
    issues.push(...(page.issues ?? []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < 2000);
  return issues;
}

/** Jira key for each demo key that already exists as a labelled work item. */
function jiraKeysByDemoKey(issues) {
  return new Map([...indexDemoIssues(issues)].map(([demoKey, issue]) => [demoKey, issue.key]));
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
      log.push(`Added ${add.length} work types to "${scheme.name}"`);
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

  return { summary: log.length ? `${log.length} changes` : 'Already set up', log };
}

// ---------------------------------------------------------------- step 2

async function stepItems({ projectKey }) {
  const project = await getProject(projectKey);
  const types = planIssueTypes(await jira('List work types', route`/rest/api/3/issuetype`));
  if (types.missing.length) throw new Error('Work types are missing: run the "schema" step first.');

  const todo = planItems(NODES, indexDemoIssues(await searchProject(project.key, ['summary', 'labels'])));
  const log = [];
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
      log.push(`Could not create ${node?.key ?? '?'}: ${why.join('; ') || 'unknown error'}`);
    }
    log.push(`Created ${res.issues?.length ?? 0} work items`);
  }
  const failed = log.some((line) => line.startsWith('Could not'));
  if (failed) throw new Error(log.join('\n'));
  return { summary: todo.length ? `Created ${todo.length} work items` : 'All work items exist', log };
}

// ---------------------------------------------------------------- step 3

async function stepLinks({ projectKey }) {
  const project = await getProject(projectKey);
  const issues = await searchProject(project.key, ['summary', 'labels', 'issuelinks']);
  const keys = jiraKeysByDemoKey(issues);
  const todo = planLinks(EDGES, keys, existingLinkSet(issues, EDGE_KIND_BY_LINK_TYPE));
  if (!todo.length) return { summary: 'All links exist', log: [] };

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
  return { summary: `Created ${todo.length} links`, log: [`Link orientation: ${flipped ? 'flipped' : 'as sent'}`] };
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

/** Accept only an https site origin (no path), so links we write are well-formed. */
function siteOrigin(siteUrl) {
  try {
    const url = new URL(siteUrl);
    if (url.protocol === 'https:') return url.origin;
  } catch {
    // fall through
  }
  throw new Error('The page did not send a valid site URL.');
}

async function stepDocs({ projectKey, siteUrl }) {
  const site = siteOrigin(siteUrl);
  const project = await getProject(projectKey);
  const keys = jiraKeysByDemoKey(await searchProject(project.key, ['summary', 'labels']));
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

  return { summary: `Space ${space.key}: ${pages.size} pages, ${remote.length} remote links`, log };
}

// ---------------------------------------------------------------- entry

const HANDLERS = { schema: stepSchema, items: stepItems, links: stepLinks, docs: stepDocs };

/** Run one setup step. Answers { ok, summary, log } or { ok: false, error }. */
export async function runSetupStep({ step, projectKey, siteUrl }) {
  const handler = HANDLERS[step];
  if (!handler) return { ok: false, error: `Unknown setup step "${step}".` };
  try {
    return { ok: true, ...(await handler({ projectKey, siteUrl })) };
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
