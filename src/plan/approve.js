// Approve a re-verification plan for a change request:
//   1. re-run the analysis on the server (the browser's copy is never trusted)
//   2. create a sub-task under the change request for each definitely affected
//      item, linked to that item ("relates to")
//   3. save the plan on the change request (issue property)
//   4. write the Change Impact Analysis record to Confluence
//
// Re-running is safe. With an unchanged analysis nothing new is created (a
// missing Confluence record is retried). If the impact has drifted since the
// last approval, only newly affected items get tasks; existing tasks carry over.
import { route } from '@forge/api';
import { jira, confluence, mapLimit } from '../platform/rest.js';
import { siteOrigin } from '../platform/site.js';
import { analyzeIssue } from '../analysis/analyze.js';
import { designSpaceKey, ISSUE_TYPES } from '../jira/schema.js';
import { readPlan, writePlan } from './store.js';
import { PLAN_LABEL, taskItems, taskSummary, taskDescription, recordTitle, recordBody } from './record.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-[0-9]+$/;
const CONCURRENCY = 5;

/** The project's sub-task work type id. */
async function subtaskTypeId(projectKey) {
  const project = await jira('Read project', route`/rest/api/3/project/${projectKey}`);
  const type = (project.issueTypes ?? []).find((t) => t.subtask);
  if (!type) throw new Error(`Space ${projectKey} has no sub-task work type, so plan tasks cannot be created.`);
  return { projectId: project.id, typeId: type.id };
}

/** Create sub-tasks for `items` under `parentKey`. Answers [{ key, itemKey, action }]. */
async function createTasks(parentKey, items, analysis) {
  if (!items.length) return [];
  const { projectId, typeId } = await subtaskTypeId(parentKey.split('-')[0]);
  const created = [];
  for (let i = 0; i < items.length; i += 50) {
    const chunk = items.slice(i, i + 50);
    const res = await jira('Create plan tasks', route`/rest/api/3/issue/bulk`, {
      method: 'POST',
      body: {
        issueUpdates: chunk.map((item) => ({
          fields: {
            project: { id: String(projectId) },
            issuetype: { id: String(typeId) },
            parent: { key: parentKey },
            summary: taskSummary(item),
            labels: [PLAN_LABEL],
            description: taskDescription(item, analysis),
          },
        })),
      },
    });
    if (res.errors?.length) {
      const first = res.errors[0];
      const why = Object.values(first.elementErrors?.errors ?? {}).concat(first.elementErrors?.errorMessages ?? []);
      throw new Error(`Could not create ${res.errors.length} plan task(s): ${why.join('; ') || 'unknown error'}`);
    }
    // With no errors, the answer lists the new items in request order.
    res.issues.forEach((issue, index) =>
      created.push({ key: issue.key, itemKey: chunk[index].key, action: chunk[index].action, itemType: chunk[index].type })
    );
  }

  // Link each task to the work item it is about, so the trace is clickable
  // both ways. Best effort: a failed link does not undo the plan.
  // Only real work items get a link. Choosing by type, not by key shape,
  // matters: a demo pull request "PR-182" looks like a Jira key, and on a site
  // with a project called PR the task would be linked to the wrong item.
  await mapLimit(
    created.filter((t) => ISSUE_TYPES[t.itemType] && ISSUE_KEY.test(t.itemKey)),
    CONCURRENCY,
    (task) =>
      jira('Link plan task', route`/rest/api/3/issueLink`, {
        method: 'POST',
        body: { type: { name: 'Relates' }, inwardIssue: { key: task.key }, outwardIssue: { key: task.itemKey } },
      }).catch((error) => console.warn(`Could not link ${task.key} to ${task.itemKey}`, error.message))
  );
  return created;
}

/** Write the audit record into the project's design space. Answers { id, title, url }. */
async function writeRecord(projectKey, analysis, plan, site) {
  const spaceKey = designSpaceKey(projectKey);
  const space = (await confluence('Find design space', route`/wiki/api/v2/spaces?keys=${spaceKey}`)).results?.[0];
  if (!space) throw new Error(`Confluence space ${spaceKey} does not exist. Run the demo setup or create it.`);

  const title = recordTitle(analysis, plan.approvedAt);
  let page = (await confluence('Find record', route`/wiki/api/v2/pages?space-id=${space.id}&title=${title}`)).results?.[0];
  if (!page) {
    page = await confluence('Create record', route`/wiki/api/v2/pages`, {
      method: 'POST',
      body: {
        spaceId: space.id,
        status: 'current',
        title,
        body: { representation: 'storage', value: recordBody(analysis, plan, site) },
      },
    });
  }
  return { id: page.id, title, url: `${site}/wiki${page._links?.webui ?? ''}` };
}

/**
 * Approve the plan for `issueKey` as `accountId`.
 * Answers { plan, created } where created says whether anything new was made.
 */
export async function approvePlan(issueKey, siteUrl, accountId, cloudId) {
  const site = siteOrigin(siteUrl);
  const analysis = await analyzeIssue(issueKey, site, cloudId);
  if (!analysis.supported) throw new Error(`${issueKey} is not a change request, requirement or risk control.`);
  const projectKey = issueKey.split('-')[0];

  let plan = await readPlan(issueKey);
  let created = false;

  if (!plan || plan.fingerprint !== analysis.fingerprint) {
    // Keep tasks from an earlier approval; create tasks only for new items.
    const earlier = new Map((plan?.tasks ?? []).map((t) => [t.itemKey, t]));
    const todo = taskItems(analysis).filter((item) => !earlier.has(item.key));
    const fresh = await createTasks(issueKey, todo, analysis);
    plan = {
      fingerprint: analysis.fingerprint,
      ruleset: analysis.ruleset,
      accountId,
      approvedAt: new Date().toISOString(),
      tasks: [...earlier.values(), ...fresh],
      summary: { total: analysis.summary.total, definite: analysis.summary.definite, conditional: analysis.summary.conditional },
      supersedes: plan?.fingerprint ?? null,
      record: null,
    };
    // Save before writing the record, so a retry never duplicates tasks.
    await writePlan(issueKey, plan);
    created = true;
  }

  if (!plan.record) {
    try {
      plan.record = await writeRecord(projectKey, analysis, plan, site);
      delete plan.recordError;
    } catch (error) {
      plan.recordError = String(error?.message ?? error);
    }
    await writePlan(issueKey, plan);
    created = true;
  }

  return { plan, created };
}
