// Teamwork Graph (TWG) client for Forge backend functions.
//
// Things worth knowing about the TWG API (Preview):
// - Calls run as the current user (`asUser`), so results are permission-filtered
//   for that person. A web trigger or scheduled job has no user and cannot call it.
// - A missing scope is not an error: the query succeeds and the objects that
//   need the scope are silently left out. Treat "empty" with suspicion.
// - Curated connections return at most 25 rows per page; page with `after`.
// - A rate-limited call can come back with errors and no data. We retry
//   transient errors with backoff and report "could not read" rather than
//   pretending the result is empty.
import api from '@forge/api';

export const PAGE_SIZE = 25;
const OP_PREFIX = 'rippletrace_';
const TRANSIENT = /RATE_LIMIT|THROTTL|429|502|503|504|timeout/i;
// Keep the backoff short enough to leave room for Jira approval writes.
const MAX_RETRIES = 1;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** ARI helpers. The site id is the cloudId Forge passes in every invocation context. */
export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;
export const pageAri = (cloudId, pageId) => `ari:cloud:confluence:${cloudId}:page/${pageId}`;

/**
 * Run one GraphQL query against TWG as the current user.
 * The query text must contain `query OP(` which is replaced with a named operation.
 * Never throws: answers { ok, data, error, ms }.
 */
export async function twgQuery(opName, queryText, variables = {}) {
  const operationName = `${OP_PREFIX}${opName}`;
  const text = queryText.replace('query OP', `query ${operationName}`);
  const started = Date.now();

  for (let attempt = 0; ; attempt += 1) {
    let status = 0;
    let json = null;
    try {
      const res = await api.asUser().requestTeamworkGraph(text, variables, operationName);
      status = res.status;
      json = await res.json().catch(() => null);
    } catch (error) {
      json = { errors: [{ message: String(error?.message ?? error) }] };
    }

    const errors = Array.isArray(json?.errors) ? json.errors : [];
    const firstError = errors[0]
      ? `${errors[0].extensions?.classification ?? errors[0].extensions?.errorType ?? 'error'}: ${String(errors[0].message).slice(0, 200)}`
      : status >= 400
        ? `http-${status}`
        : null;

    if (!firstError && json?.data) return { ok: true, data: json.data, ms: Date.now() - started };

    if (attempt < MAX_RETRIES && TRANSIENT.test(`${firstError} ${status}`)) {
      await sleep(Math.min(1200, 200 * 2 ** attempt) + Math.floor(Math.random() * 250));
      continue;
    }
    return { ok: false, error: firstError ?? 'no-data', data: json?.data ?? null, ms: Date.now() - started };
  }
}

/**
 * Read every page of a curated connection. `field` is the root field name.
 * Answers { ok, nodes, complete, error }. complete=false means we stopped early.
 */
export async function twgQueryAll(opName, queryText, variables, field, maxPages = 4) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < maxPages; page += 1) {
    const r = await twgQuery(opName, queryText, { ...variables, first: PAGE_SIZE, after });
    if (!r.ok) return { ok: nodes.length > 0, nodes, complete: false, error: r.error };
    const conn = r.data?.[field];
    if (!conn || !Array.isArray(conn.edges)) return { ok: false, nodes, complete: false, error: 'no-connection' };
    // The queries request pageInfo explicitly. If it or a node is missing,
    // keep the evidence we did receive without calling it a complete read.
    const pageNodes = conn.edges.map((edge) => edge?.node).filter(Boolean);
    nodes.push(...pageNodes);
    if (pageNodes.length !== conn.edges.length || typeof conn.pageInfo?.hasNextPage !== 'boolean') {
      return { ok: true, nodes, complete: false, error: 'incomplete-page' };
    }
    if (!conn.pageInfo.hasNextPage) return { ok: true, nodes, complete: true };
    // An advertised next page without a cursor is incomplete, even when
    // the current page contains no results.
    if (!conn.pageInfo.endCursor) return { ok: true, nodes, complete: false, error: 'missing-cursor' };
    after = conn.pageInfo.endCursor;
  }
  return { ok: true, nodes, complete: false, error: 'stopped-after-max-pages' };
}

export const QUERIES = Object.freeze({
  linkedPullRequests: `query OP($id: ID!, $first: Int, $after: String) {
    jiraWorkItemLinkedExternalPullRequests(id: $id, first: $first, after: $after) {
      edges { node { __typename ... on ExternalPullRequest { id displayId displayName title url status author { name ... on AtlassianUser { accountId } } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  linkedDeployments: `query OP($id: ID!, $first: Int, $after: String) {
    jiraWorkItemLinkedExternalDeployments(id: $id, first: $first, after: $after) {
      edges { node { __typename ... on ExternalDeployment { id displayName url state environment { displayName type } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  // Field names checked against the AtlassianUser reference: accountId and
  // name (there is no displayName on graph users).
  pageOwners: `query OP($id: ID!, $first: Int, $after: String) {
    confluencePageOwners(id: $id, first: $first, after: $after) {
      edges { node { __typename ... on AtlassianUser { accountId name } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  userTeams: `query OP($userId: ID!, $first: Int, $after: String) {
    atlassianUserInTeams(userId: $userId, first: $first, after: $after) {
      edges { node { __typename ... on AtlassianTeam { id displayName } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
});
