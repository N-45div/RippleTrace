// Approval runs as the signed-in user. A plan is published only after all
// required tasks exist. Subsequent best-effort work cannot invalidate it.
import { route } from '@forge/api';
import { jira, confluence, mapLimit } from '../platform/rest.js';
import { siteOrigin } from '../platform/site.js';
import { analyzeIssue } from '../analysis/analyze.js';
import { withPlan } from '../analysis/plan-view.js';
import { designSpaceKey, ISSUE_TYPES } from '../jira/schema.js';
import { readPlan, writePlan } from './store.js';
import { PLAN_LABEL, taskSummary, taskDescription, recordTitle, recordBody } from './record.js';
import { reviewerDecision } from './reviewer.js';
import { chooseSpace } from './destination.js';
import {
  TASK_PROPERTY, PENDING_PROPERTY, remainingTasks,
  targetFor, createBatches, checkPlanSize, followUps,
} from './tasks.js';

const CONCURRENCY = 5;

// An optional record failure should never prevent Jira approval. Resolve the
// destination while the analysis is running, including for the modal preview.
export async function recordDestination(projectKey) {
  try {
    return await chooseSpace(designSpaceKey(projectKey), projectKey, {
      findDesign: async (key) =>
        (await confluence('Find design space', route`/wiki/api/v2/spaces?keys=${key}&status=current`)).results?.[0],
      listSpaces: async () =>
        (await confluence('List spaces', route`/wiki/api/v2/spaces?status=current&limit=25`)).results ?? [],
      operations: async (id) =>
        (await confluence('Check page creation', route`/wiki/api/v2/spaces/${id}/operations`)).operations ?? [],
      mapLimit,
    });
  } catch (error) {
    return { error: String(error.message).slice(0, 300) };
  }
}

async function writeRecord(analysis, plan, site, destination, confirmedSpace) {
  if (destination.error) throw new Error(destination.error);
  if (destination.key !== confirmedSpace) {
    throw new Error('The proposed Confluence space changed. Review the destination and retry the record.');
  }
  const { id, key, fallback } = destination;
  const title = recordTitle(analysis, plan.approvedAt);
  // A timeout may have happened after the page was published. Reuse it.
  let page = (await confluence('Find record', route`/wiki/api/v2/pages?space-id=${id}&title=${title}`)).results?.[0];
  if (!page) {
    page = await confluence('Create record', route`/wiki/api/v2/pages`, {
      method: 'POST',
      body: {
        spaceId: id, status: 'current', title,
        body: { representation: 'storage', value: recordBody(analysis, plan, site) },
      },
    });
  }
  const url = `${site}/wiki${page._links?.webui ?? `/spaces/${key}/pages/${page.id}`}`;
  return { id: page.id, title, url, spaceKey: key, fallback };
}

/** Direct reads avoid Jira search indexing lag after a partial bulk create.
 * The child's property is written atomically with its creation. It survives
 * even if the resolver was interrupted before it could save the parent plan.
 */
async function recoverChildren(parentKey, plan) {
  const parent = await jira('Read sub-tasks', route`/rest/api/3/issue/${parentKey}?fields=subtasks&properties=${PENDING_PROPERTY}`);
  const known = new Set((plan?.tasks ?? []).map((task) => task.key));
  const current = new Set((parent.fields.subtasks ?? []).map((task) => task.key));
  const pending = parent.properties?.[PENDING_PROPERTY]?.keys ?? [];
  const keys = [...new Set([...current, ...pending])].filter((key) => !known.has(key));
  const children = [];
  for (let i = 0; i < keys.length; i += 100) {
    const batch = keys.slice(i, i + 100);
    const result = await jira('Recover plan tasks', route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      body: { issueIdsOrKeys: batch, fields: ['parent'], properties: [TASK_PROPERTY] },
    });
    // A checkpoint can outlive a deleted child. Treat those keys as hints
    // for recovery, but require a readable match for every current child.
    // Otherwise we might create a duplicate of a task we cannot inspect.
    const matching = (result.issues ?? []).filter((issue) => issue.fields?.parent?.key === parentKey);
    const recovered = new Set(matching.map((issue) => issue.key));
    if (batch.some((key) => current.has(key) && !recovered.has(key))) {
      throw new Error('Some existing sub-tasks could not be checked. Retry when they are visible to avoid duplicates.');
    }
    children.push(...matching);
  }
  return children;
}

async function createTasks(parentKey, project, todo, analysis, recovered) {
  if (!todo.length) return [];
  const type = project.issueTypes?.find((t) => t.subtask);
  if (!type) throw new Error(`Space ${project.key} has no sub-task work type.`);

  return createBatches(todo, (batch) => jira('Create plan tasks', route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    body: {
      issueUpdates: batch.map((item) => ({
        // Keep Jira's default assignment at creation time. A user who can
        // create tasks may lack permission to assign them to the owner.
        fields: {
          project: { id: String(project.id) },
          issuetype: { id: String(type.id) },
          parent: { key: parentKey },
          summary: taskSummary(item),
          labels: [PLAN_LABEL],
          description: taskDescription(item, analysis),
        },
        properties: [{ key: TASK_PROPERTY, value: targetFor(item) }],
      })),
    },
  }), (keys) => jira('Save partial task keys', route`/rest/api/3/issue/${parentKey}/properties/${PENDING_PROPERTY}`, {
    method: 'PUT', body: { keys: [...recovered.map((task) => task.key), ...keys] },
  }));
}

async function applyJob(job) {
  if (job.kind === 'assign') {
    return jira('Assign plan task', route`/rest/api/3/issue/${job.key}/assignee`, {
      method: 'PUT', body: { accountId: job.accountId },
    });
  }
  if (job.kind === 'label') {
    // An additive edit preserves demo and customer labels. The gaps view
    // derives current suspect status from unfinished re-verification tasks.
    return jira('Mark test suspect', route`/rest/api/3/issue/${job.key}`, {
      method: 'PUT', body: { update: { labels: [{ add: 'suspect' }] } },
    });
  }
  return jira('Link plan task', route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: { type: { name: 'Relates' }, inwardIssue: { key: job.key }, outwardIssue: { key: job.itemKey } },
  });
}

async function finishTasks(analysis, fresh) {
  // Demo PRs like PR-182 look like issue keys. Only link actual Jira types.
  const jobs = followUps(analysis, fresh, (item) => Boolean(ISSUE_TYPES[item.type]));
  const failed = await mapLimit(jobs, CONCURRENCY, (job) => applyJob(job).then(() => null, () => job));
  const warnings = [];
  const messages = {
    assign: 'Owner assignment unavailable, Jira assignment retained',
    link: 'Could not link tasks',
    label: 'Could not add suspect label',
  };
  for (const [kind, message] of Object.entries(messages)) {
    const keys = failed.filter((job) => job?.kind === kind).map((job) => job.key);
    if (keys.length) warnings.push(`${message} (${keys.length}) · ${keys.slice(0, 5).join(', ')}`);
  }
  return warnings;
}

/** Log only phase names, issue keys, counts and elapsed milliseconds. */
export async function approvePlan(issueKey, siteUrl, accountId, cloudId, confirmedSpace, reviewedFingerprint) {
  const site = siteOrigin(siteUrl);
  const projectKey = issueKey.split('-')[0];
  const start = Date.now();
  const timed = async (phase, work, count = 0) => {
    const began = Date.now();
    try {
      return await work();
    } finally {
      console.info(`APPROVAL ${phase}`, { issueKey, count, ms: Date.now() - began });
    }
  };

  const [analysis, state, project, destination] = await timed('read', () => Promise.all([
    analyzeIssue(issueKey, site, cloudId),
    readPlan(issueKey).then(async (previous) => ({ previous, children: await recoverChildren(issueKey, previous) })),
    jira('Read project', route`/rest/api/3/project/${projectKey}`),
    recordDestination(projectKey),
  ]));
  if (!analysis.supported) throw new Error(`${issueKey} cannot start an impact analysis.`);
  if (reviewedFingerprint && analysis.fingerprint !== reviewedFingerprint) {
    throw new Error('The impact changed while the panel was open. Select Re-run and review the new scope.');
  }

  const { previous, children } = state;
  let plan = previous;
  const changed = !previous || previous.fingerprint !== analysis.fingerprint;
  let fresh = [];
  if (changed) {
    const { earlier, recovered, todo } = remainingTasks(analysis, previous, children);
    const { total, definite, conditional } = analysis.summary;
    plan = {
      fingerprint: analysis.fingerprint, ruleset: analysis.ruleset, accountId,
      ...reviewerDecision(accountId, analysis.root.reporterAccountId),
      approvedAt: new Date().toISOString(),
      tasks: [...earlier, ...recovered],
      summary: { total, definite, conditional },
      supersedes: previous?.fingerprint ?? null,
      record: null,
    };
    checkPlanSize(plan, todo);
    const created = await timed('create', () => createTasks(issueKey, project, todo, analysis, recovered), todo.length);
    plan.tasks.push(...created);
    fresh = [...recovered, ...created];
    // This checkpoint precedes all optional writes. A later timeout should
    // offer a record retry without ever re-creating these tasks.
    await timed('save', () => writePlan(issueKey, plan), plan.tasks.length);
  }

  const needsRecord = !plan.record;
  // The resolver already has the authoritative impact result. Refresh
  // only task statuses in parallel with optional writes, so the panel
  // doesn't repeat the entire Jira traversal and Graph queries on success.
  const [view, warnings, record] = await Promise.all([
    timed('status', () => withPlan(analysis, plan), plan.tasks?.length ?? 0),
    changed ? timed('tasks', () => finishTasks(analysis, fresh), fresh.length) : plan.warnings,
    needsRecord
      ? timed('record', () => writeRecord(analysis, plan, site, destination, confirmedSpace))
          .catch((error) => ({ error: String(error.message).slice(0, 400) }))
      : plan.record,
  ]);
  if (needsRecord) {
    if (warnings?.length) plan.warnings = warnings;
    if (record.error) plan.recordError = record.error;
    else {
      plan.record = record;
      delete plan.recordError;
    }
    await writePlan(issueKey, plan);
  }
  console.info('APPROVAL total', { issueKey, count: plan.tasks?.length ?? 0, ms: Date.now() - start });
  return { ...view, plan, destination, created: changed || needsRecord };
}
