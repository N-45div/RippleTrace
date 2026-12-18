// Shape analysis results for the Rovo agent.
//
// What an action returns is what the agent reasons over, so these answers are
// compact, carry only facts the engine decided, and state their own limits
// (read-only, no compliance claims). Pure functions: unit tested.

import { NODE_TYPES } from '../engine/model.js';
import { labelOf } from '../engine/display.js';

// Rovo item references look like Jira keys (AUR-5) or demo keys (SRS-1, SDD-4.2).
// Strict, so a hallucinated input can never inject text into JQL.
const ITEM_REF = /^[A-Z][A-Z0-9]*-[0-9]+(?:\.[0-9]+)?$/;
const PROJECT_REF = /^[A-Z][A-Z0-9_]{1,9}$/;

/** Normalise an item reference from the model ("srs-1 " -> "SRS-1"), or null if invalid. */
export function itemRef(raw) {
  const value = String(raw ?? '').trim().toUpperCase();
  return ITEM_REF.test(value) ? value : null;
}

/** Normalise a project key from the model, or null if invalid. */
export function projectRef(raw) {
  const value = String(raw ?? '').trim().toUpperCase();
  return PROJECT_REF.test(value) ? value : null;
}

/** True if `item` is the one the user means: by Jira key or by demo-key prefix ("TC-9: ..."). */
export const matchesRef = (item, ref) => item.key === ref || (item.title ?? '').toUpperCase().startsWith(`${ref}:`);

const NOTE =
  'Read-only analysis by Ripple Trace. It supports evidence for IEC 62304 §7.4 and §8.2 change control. It does not establish compliance. ' +
  'A person approves the re-verification plan in the Ripple Trace panel on the change.';

// Design pages and pull requests are not Jira work items: their internal keys
// (page:5865473, pr:...) only confused the agent's answers, and demo PR titles
// already start with their number. For them the title is the reference.
const NOT_WORK_ITEMS = new Set([NODE_TYPES.DESIGN_PAGE, NODE_TYPES.PULL_REQUEST]);

/** Give Rovo the engine's decision and reason together. When an item is
 * conditional, include which review must result in a change before acting.
 * Fields left undefined drop out of the JSON returned to the agent.
 */
function itemLine(item) {
  return {
    item: NOT_WORK_ITEMS.has(item.type) ? undefined : item.key,
    title: item.title,
    type: item.typeLabel,
    action: item.actionLabel,
    definite: !item.conditional,
    onlyIfChanged: item.conditional ? item.via : undefined,
    why: item.why,
    standard: item.reference,
    owner: item.owner?.displayName ?? undefined,
  };
}

/** Answer for "what does changing X affect?". `plan` is the stored plan or null. */
export function formatAnalysis(analysis, plan) {
  if (!analysis.supported) {
    return {
      change: analysis.root.key,
      result: `${analysis.root.key} is a ${analysis.root.typeLabel ?? 'work item'}; impact analysis starts from a Change Request, Requirement or Risk Control.`,
    };
  }
  const s = analysis.summary;
  return {
    change: `${analysis.root.key}: ${analysis.root.title}`,
    changedRiskControls: analysis.changed.filter((item) => item.type === NODE_TYPES.RISK_CONTROL).map((item) => item.key),
    summary: `${s.total} downstream item${s.total === 1 ? '' : 's'} affected · ${s.definite} definitely, ${s.conditional} only if a reviewed item changes. Safety-relevant: ${s.safetyRelevant ? 'yes' : 'no'}.`,
    definitelyAffected: analysis.impacted.filter((i) => !i.conditional).map(itemLine),
    affectedOnlyIf: analysis.impacted.filter((i) => i.conditional).map(itemLine),
    fingerprint: analysis.fingerprint,
    ruleset: analysis.ruleset,
    approvedPlan: plan
      ? {
          approvedOn: plan.approvedAt?.slice(0, 10),
          tasks: plan.tasks?.length ?? 0,
          stillMatches: plan.fingerprint === analysis.fingerprint,
          record: plan.record?.url ?? undefined,
        }
      : 'none yet',
    note: NOTE,
  };
}

/** Answer for "why is Y affected by changing X?". */
export function explainItem(analysis, ref) {
  if (!analysis.supported) return formatAnalysis(analysis, null);
  const item = [...analysis.changed, ...analysis.impacted].find((i) => matchesRef(i, ref));
  if (!item) {
    return {
      item: ref,
      affected: false,
      result: `${ref} is not affected by changing ${analysis.root.key}: no traceability link path reaches it within 4 hops.`,
      fingerprint: analysis.fingerprint,
    };
  }
  return {
    item: NOT_WORK_ITEMS.has(item.type) ? item.title : `${item.key}: ${item.title}`,
    affected: true,
    action: item.actionLabel,
    definite: !item.conditional,
    onlyIfChanged: item.conditional ? item.via : undefined,
    why: item.why,
    linkPath: item.trail,
    standard: item.reference,
    fingerprint: analysis.fingerprint,
    note: NOTE,
  };
}

/** Answer for "what traceability gaps does space P have?". */
export function formatGaps(result) {
  const c = result.coverage;
  const pct = (v) => (v.total ? `${v.covered}/${v.total}` : 'n/a');
  return {
    space: result.projectKey,
    itemsScanned: result.scanned,
    coverage: {
      leafRequirementsWithTest: pct(c.requirements),
      riskControlsVerified: pct(c.riskControls),
      hazardsWithRiskControl: pct(c.hazards),
    },
    gaps: result.gaps.map((g) => ({ item: g.key, title: g.title, type: g.typeLabel, gap: g.label })),
    suspectTests: (result.suspectTests ?? []).map((t) => ({ item: t.key, title: t.title, outstanding: t.labelOnly ? 'unknown' : t.outstanding })),
    note: 'Gaps are links an auditor would expect but that do not exist yet. Read-only scan by Ripple Trace.',
  };
}

/** Explain the existing decision without asking a language model to infer
 * readiness from progress or fingerprint drift. Resolve non-Jira keys before
 * returning missing items to Rovo or an MCP client.
 */
export function formatClosure(analysis, decision) {
  const change = analysis.root.key;
  if (analysis.root.type !== NODE_TYPES.CHANGE_REQUEST) {
    return { change, applicable: false, result: 'The closure gate applies only to Change Requests.' };
  }
  const missing = new Set(decision.uncovered);
  return {
    change,
    applicable: true,
    ready: decision.ready,
    tasks: decision.tasks,
    done: decision.done,
    blockers: decision.reasons,
    uncovered: analysis.impacted.filter((item) => missing.has(item.key)).map(labelOf),
    openTasks: decision.openTasks,
    note: 'Read-only preview based on work visible to you. Jira checks the configured workflow again at transition time.',
  };
}
