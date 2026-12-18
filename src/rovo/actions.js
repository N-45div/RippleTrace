// Rovo actions for the "Ripple Auditor" agent. All are read-only (GET).
//
// Each handler receives (payload, context): payload holds the inputs the model
// extracted from the chat plus, on an issue or page, a `context` object from
// the product; context holds the user's accountId. Inputs come from an LLM
// and may be wrong, so they are validated strictly and the product context is
// used as the fallback. All reads run asUser, so Jira's permissions apply.
import { route } from '@forge/api';
import { jira } from '../platform/rest.js';
import { searchIssues } from '../jira/search.js';
import { DEMO_LABEL } from '../jira/schema.js';
import { demoKeyOf } from '../setup/plan.js';
import { analyzeIssue } from '../analysis/analyze.js';
import { findProjectGaps } from '../analysis/gaps-live.js';
import { readPlan } from '../plan/store.js';
import { closureFor } from '../gate/check.js';
import { NODE_TYPES } from '../engine/model.js';
import { itemRef, projectRef, formatAnalysis, explainItem, formatGaps, formatClosure } from './format.js';

/** Site origin from the product context (e.g. the issue URL), if any. */
function siteFrom(payload) {
  const url = payload?.context?.jira?.url ?? payload?.context?.confluence?.url;
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

/**
 * Turn a reference into a Jira key. "AUR-5" is used as is when it exists;
 * a demo key such as "SRS-1" is looked up among the labelled demo items.
 */
async function resolveKey(ref) {
  const direct = await jira('Read work item', route`/rest/api/3/issue/bulkfetch`, {
    method: 'POST',
    body: { issueIdsOrKeys: [ref], fields: ['summary'] },
  });
  if (direct.issues?.length) return direct.issues[0].key;

  // `ref` passed itemRef(), so it is safe inside the quoted JQL phrase.
  const hits = await searchIssues(`labels = "${DEMO_LABEL}" AND summary ~ "\\"${ref}\\""`, ['summary'], 50);
  return hits.find((i) => demoKeyOf(i.fields?.summary) === ref)?.key ?? null;
}

/** The change to analyse: the `issueKey` input, else the issue the chat is open on. */
async function changeKeyFrom(payload, inputName) {
  const ref = itemRef(payload?.[inputName]) ?? itemRef(payload?.context?.jira?.issueKey);
  if (!ref) return { error: 'Tell me which change, requirement or risk control to analyse, e.g. "CR-1" or "AUR-2".' };
  const key = await resolveKey(ref);
  return key ? { key, ref } : { error: `I could not find a work item called ${ref} that you can see.` };
}

/** Wrap a handler so a failure becomes a plain answer the agent can relay. */
const safely = (name, fn) => async (payload, context) => {
  try {
    return await fn(payload, context);
  } catch (error) {
    console.error(`rovo action ${name} failed`, error);
    return { error: `Ripple Trace could not complete this: ${String(error?.message ?? error)}` };
  }
};

/** "What does changing X affect?" */
export const analyzeImpactAction = safely('analyze-impact', async (payload, context) => {
  const change = await changeKeyFrom(payload, 'changeKey');
  if (change.error) return { error: change.error };
  const analysis = await analyzeIssue(change.key, siteFrom(payload), payload?.context?.cloudId ?? context?.cloudId);
  const plan = analysis.supported ? await readPlan(change.key) : null;
  return formatAnalysis(analysis, plan);
});

/** "Why is Y affected by changing X?" */
export const explainItemAction = safely('explain-item', async (payload, context) => {
  const change = await changeKeyFrom(payload, 'changeKey');
  if (change.error) return { error: change.error };
  const ref = itemRef(payload?.itemKey);
  if (!ref) return { error: 'Tell me which item to explain, e.g. "TC-9" or "AUR-14".' };
  const analysis = await analyzeIssue(change.key, siteFrom(payload), payload?.context?.cloudId ?? context?.cloudId);
  return explainItem(analysis, ref);
});

/** "What traceability gaps does space P have?" */
export const findGapsAction = safely('find-gaps', async (payload) => {
  const project = projectRef(payload?.projectKey) ?? projectRef(payload?.context?.jira?.projectKey);
  if (!project) return { error: 'Tell me which Jira space to scan, e.g. "AUR".' };
  return formatGaps(await findProjectGaps(project, siteFrom(payload)));
});

/** Match the validator's Jira-only coverage check, but always as the user.
 * The user's issue visibility may differ from the validator's. A preview
 * cannot grant permission to transition or guarantee the workflow outcome.
 */
export const checkClosureGateAction = safely('check-closure-gate', async (payload) => {
  const change = await changeKeyFrom(payload, 'changeKey');
  if (change.error) return { error: change.error };
  const analysis = await analyzeIssue(change.key, siteFrom(payload), undefined);
  if (analysis.root.type !== NODE_TYPES.CHANGE_REQUEST) return formatClosure(analysis);
  const plan = await readPlan(change.key);
  return formatClosure(analysis, await closureFor(analysis, plan));
});
