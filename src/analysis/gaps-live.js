// Traceability gaps and coverage for a whole Jira space, as the current user.
//
// One paged search reads the links and approved plans. Only re-verification
// tasks need a separate bulk status read.
import { searchRippleItems } from '../jira/search.js';
import { createJiraGraphProvider, ISSUE_FIELDS } from '../jira/graph-provider.js';
import { findGaps, GAP_TYPES, suspectTests } from '../engine/gaps.js';
import { PLAN_PROPERTY } from '../plan/record.js';
import { readTaskStatuses } from '../gate/check.js';
import { siteOrigin } from '../platform/site.js';
import { NODE_TYPES as T, EDGE_KINDS as E, NODE_TYPE_LABELS } from '../engine/model.js';

/** Snapshot provider for a project's Ripple Trace work items. */
async function projectSnapshot(projectKey, site) {
  const issues = await searchRippleItems(projectKey, {
    fields: [...ISSUE_FIELDS, 'labels'],
    max: 2000,
    properties: [PLAN_PROPERTY],
  });
  // Everything is ingested up front; items outside the space are not followed.
  const provider = createJiraGraphProvider({ siteUrl: site, fetchIssues: async () => [], fetchRemoteLinks: async () => [] });
  provider.ingest(issues);
  const labelled = new Set(issues.filter((i) => i.fields.labels?.includes('suspect')).map((i) => i.key));
  const tasks = issues.flatMap((i) => i.properties?.[PLAN_PROPERTY]?.tasks ?? []).filter((task) => task.action === 'REVERIFY');
  return { provider, labelled, tasks };
}

/**
 * Gaps plus coverage figures for `projectKey`:
 *   requirements: leaf requirements with a verifying test
 *   riskControls: risk controls whose effectiveness is verified by a test
 *   hazards:      hazards with at least one risk control
 */
export async function findProjectGaps(projectKey, siteUrl) {
  const site = siteUrl ? siteOrigin(siteUrl) : '';
  const { provider, labelled, tasks } = await projectSnapshot(projectKey, site);
  const nodes = await provider.listNodes();
  const [gaps, statuses] = await Promise.all([
    findGaps(provider),
    readTaskStatuses([...new Set(tasks.map((task) => task.key))]),
  ]);

  const count = (gapId) => gaps.filter((g) => g.gap === gapId).length;
  const ofType = (type) => nodes.filter((n) => n.type === type);
  let leafRequirements = 0;
  for (const req of ofType(T.REQUIREMENT)) {
    const edges = await provider.getEdges(req.key);
    if (!edges.some((e) => e.kind === E.DERIVES && e.dir === 'in')) leafRequirements += 1;
  }
  const coverage = {
    requirements: { covered: leafRequirements - count('UNVERIFIED_REQUIREMENT'), total: leafRequirements },
    riskControls: { covered: ofType(T.RISK_CONTROL).length - count('UNVERIFIED_RISK_CONTROL'), total: ofType(T.RISK_CONTROL).length },
    hazards: { covered: ofType(T.HAZARD).length - count('UNMITIGATED_HAZARD'), total: ofType(T.HAZARD).length },
  };

  return {
    projectKey,
    scanned: nodes.length,
    coverage,
    suspectTests: suspectTests(nodes, labelled, tasks, statuses),
    gaps: gaps.map((g) => ({ ...g, typeLabel: NODE_TYPE_LABELS[g.type], severity: GAP_TYPES[g.gap].severity })),
  };
}

/** Change requests, requirements and risk controls of a space, for the what-if picker. */
export async function listAnalysableItems(projectKey) {
  const issues = await searchRippleItems(projectKey, {
    nodeTypes: [T.CHANGE_REQUEST, T.REQUIREMENT, T.RISK_CONTROL],
    fields: ['summary', 'issuetype'],
    max: 500,
  });
  return issues.map((i) => ({ key: i.key, summary: i.fields?.summary ?? '', type: i.fields?.issuetype?.name ?? '' }));
}
