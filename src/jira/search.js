// Jira search helpers shared by setup, gaps and what-if.
import { route } from '@forge/api';
import { jira } from '../platform/rest.js';
import { ISSUE_TYPES, nodeTypeOfIssueType } from './schema.js';

// Jira project keys: uppercase letter, then letters, digits or underscores.
// Checked before a key is put into JQL, so it cannot inject query text.
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;

/** Throw unless `projectKey` looks like a Jira project key. */
export function assertProjectKey(projectKey) {
  if (!PROJECT_KEY.test(projectKey ?? '')) throw new Error(`"${projectKey}" is not a valid Jira project key.`);
  return projectKey;
}

/**
 * Jira can miss a newly created work type when JQL searches by name.
 * Match names against the project's work types and put only numeric IDs
 * into the query. By default, include every Jira type Ripple Trace uses.
 */
export async function searchRippleItems(projectKey, { nodeTypes = Object.keys(ISSUE_TYPES), fields, max, properties }) {
  assertProjectKey(projectKey);
  const project = await jira('Read project', route`/rest/api/3/project/${projectKey}`);
  const ids = (project.issueTypes ?? [])
    .filter((type) => nodeTypes.includes(nodeTypeOfIssueType(type.name)))
    .map((type) => type.id)
    .filter((id) => /^\d+$/.test(id));
  if (!ids.length) return [];

  const jql = `project = "${projectKey}" AND issuetype in (${ids.join(', ')}) ORDER BY key ASC`;
  return searchIssues(jql, fields, max, properties);
}

/** Every work item matching `jql`, with the requested fields (follows pagination, up to `max`). */
export async function searchIssues(jql, fields, max = 2000, properties) {
  const issues = [];
  let nextPageToken;
  do {
    const page = await jira('Search work items', route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql, fields, properties, maxResults: Math.min(100, max - issues.length), nextPageToken },
    });
    issues.push(...(page.issues ?? []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < max);
  return issues;
}
