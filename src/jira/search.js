// Jira search helpers shared by setup, gaps and what-if.
import { route } from '@forge/api';
import { jira } from '../platform/rest.js';
import { ISSUE_TYPES } from './schema.js';

// Jira project keys: uppercase letter, then letters, digits or underscores.
// Checked before a key is put into JQL, so it cannot inject query text.
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;

/** Throw unless `projectKey` looks like a Jira project key. */
export function assertProjectKey(projectKey) {
  if (!PROJECT_KEY.test(projectKey ?? '')) throw new Error(`"${projectKey}" is not a valid Jira project key.`);
  return projectKey;
}

/**
 * JQL for the Ripple Trace work items of a project, optionally only some
 * node types. Type names come from schema.js, never from user input.
 */
export function rippleItemsJql(projectKey, nodeTypes = Object.keys(ISSUE_TYPES)) {
  const names = nodeTypes.map((t) => `"${ISSUE_TYPES[t].name}"`).join(', ');
  return `project = "${assertProjectKey(projectKey)}" AND issuetype in (${names}) ORDER BY key ASC`;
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
