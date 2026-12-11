// Small helpers for calling Jira and Confluence REST APIs from resolvers.
//
// Calls run `asUser()` by default: the product checks the current user's own
// permissions, so the app can never do more than the person clicking could do
// by hand. Paths must be built with the `route` tagged template from
// @forge/api, which escapes interpolated values safely.
//
// The one exception is code wrapped in `runAsApp()` (the workflow gate):
// Jira calls a workflow validator without a user session, so there the same
// helpers call `asApp()` instead. That code must only read, and must not show
// the user anything they could not already see.
import { AsyncLocalStorage } from 'node:async_hooks';
import api from '@forge/api';

// Remembers, per async call chain, that we are inside runAsApp(). Using
// AsyncLocalStorage means the analysis code needs no extra parameter: every
// call it makes, however deep, picks up the right identity.
const appContext = new AsyncLocalStorage();

/** Run `fn` with every jira()/confluence() call inside it made as the app. */
export const runAsApp = (fn) => appContext.run(true, fn);

/** True inside runAsApp(). */
export const isRunningAsApp = () => appContext.getStore() === true;

/** Thrown for any non-2xx answer. `what` says which operation failed. */
export class ApiError extends Error {
  constructor(what, status, detail) {
    super(`${what} failed (HTTP ${status})${detail ? `: ${detail}` : ''}`);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Pull a short, readable message out of a Jira or Confluence error body.
function detailOf(body) {
  if (!body) return '';
  if (typeof body === 'string') return body.slice(0, 300);
  const messages = [
    ...(Array.isArray(body.errorMessages) ? body.errorMessages : []),
    ...(body.errors && !Array.isArray(body.errors) ? Object.values(body.errors) : []),
    ...(Array.isArray(body.errors) ? body.errors.map((e) => e.title ?? e.detail ?? JSON.stringify(e)) : []),
    body.message,
  ].filter(Boolean);
  return (messages.length ? messages.join('; ') : JSON.stringify(body)).slice(0, 300);
}

async function send(product, what, path, { method = 'GET', body } = {}) {
  const options = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const caller = isRunningAsApp() ? api.asApp() : api.asUser();
  const res = product === 'jira' ? await caller.requestJira(path, options) : await caller.requestConfluence(path, options);

  // Some endpoints answer 201/204 with an empty body.
  const text = await res.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) throw new ApiError(what, res.status, detailOf(parsed));
  return parsed;
}

/** Call the Jira REST API as the current user. Answers the parsed JSON body. */
export const jira = (what, path, options) => send('jira', what, path, options);

/** Call the Confluence REST API as the current user. Answers the parsed JSON body. */
export const confluence = (what, path, options) => send('confluence', what, path, options);

/**
 * Run `fn` over `items` with at most `limit` calls in flight, keeping order.
 * Used to stay fast without tripping product rate limits.
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
