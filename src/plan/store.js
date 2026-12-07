// The approved plan is stored as an issue property on the change request
// (key "rippletrace.plan"). Issue properties live with the work item, move
// with it, and are readable by anyone who can see it.
import { route } from '@forge/api';
import { jira, ApiError } from '../platform/rest.js';
import { PLAN_PROPERTY } from './record.js';

/** The stored plan for `issueKey`, or null if none was approved yet. */
export async function readPlan(issueKey) {
  try {
    const property = await jira('Read approved plan', route`/rest/api/3/issue/${issueKey}/properties/${PLAN_PROPERTY}`);
    return property?.value ?? null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Save (create or replace) the plan for `issueKey`. */
export async function writePlan(issueKey, plan) {
  await jira('Save approved plan', route`/rest/api/3/issue/${issueKey}/properties/${PLAN_PROPERTY}`, {
    method: 'PUT',
    body: plan,
  });
}
