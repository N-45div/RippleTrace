// How Ripple Trace's vocabulary maps onto Jira and Confluence.
//
// The engine thinks in node types and edge kinds (see engine/model.js). On a
// real site those live as:
//   - node types   -> Jira work types (issue types), or Confluence pages / PRs
//   - edge kinds   -> Jira issue link types, or remote links for pages / PRs
//
// Keeping the mapping in one file means the setup, the graph provider and the
// docs all agree on the names.
import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';

// Every demo work item gets this label so setup can find what it already made.
export const DEMO_LABEL = 'ripple-trace-demo';

// Node types stored as Jira work types. Design pages live in Confluence and
// pull requests come from the dev tool, so they are not listed here.
export const ISSUE_TYPES = Object.freeze({
  [T.CHANGE_REQUEST]: {
    name: 'Change Request',
    description: 'A proposed change to released software (IEC 62304 §8.2). Used by Ripple Trace.',
  },
  [T.REQUIREMENT]: {
    name: 'Requirement',
    description: 'A system or software requirement. Used by Ripple Trace.',
  },
  [T.RISK_CONTROL]: {
    name: 'Risk Control',
    description: 'A measure that reduces the risk of a hazard (ISO 14971). Used by Ripple Trace.',
  },
  [T.HAZARD]: {
    name: 'Hazard',
    description: 'A potential source of harm (ISO 14971). Used by Ripple Trace.',
  },
  [T.TEST_CASE]: {
    name: 'Test Case',
    description: 'A verification test for a requirement or risk control. Used by Ripple Trace.',
  },
});

// Edge kinds stored as Jira issue link types. `outward` is the phrase read
// from the canonical "from" side (engine/model.js), `inward` from the "to" side.
export const LINK_TYPES = Object.freeze({
  [E.CHANGES]: { name: 'Changes', outward: 'changes', inward: 'is changed by' },
  [E.DERIVES]: { name: 'Derives', outward: 'derives from', inward: 'is refined by' },
  [E.IMPLEMENTS]: { name: 'Implements', outward: 'implements', inward: 'is implemented by' },
  [E.MITIGATES]: { name: 'Mitigates', outward: 'mitigates', inward: 'is mitigated by' },
  [E.VERIFIES]: { name: 'Verifies', outward: 'verifies', inward: 'is verified by' },
});

// Edges that are not Jira issue links: stored as remote links on the "to" side
// (the requirement), pointing at the page or pull request.
export const REMOTE_LINK_KINDS = Object.freeze({
  [E.DOCUMENTS]: { relationship: 'is documented in', globalIdPrefix: 'rippletrace:page:' },
  [E.CODES]: { relationship: 'is implemented in code by', globalIdPrefix: 'rippletrace:pr:' },
});

// Reverse lookups: Jira name -> engine id.
//
// Names are compared case-insensitively, like Jira itself does. The setup
// reuses a site's existing type when only the case differs (many sites
// already have a "Change request" work type), so an exact-match lookup made
// every change request on such a site look untraceable in the first live run.
const lowerCaseIndex = (defs) =>
  new Map(Object.entries(defs).map(([id, def]) => [def.name.toLowerCase(), id]));
const NODE_TYPE_BY_NAME = lowerCaseIndex(ISSUE_TYPES);
const EDGE_KIND_BY_NAME = lowerCaseIndex(LINK_TYPES);

/** Engine node type for a Jira work type name, or null if it is not one of ours. */
export const nodeTypeOfIssueType = (name) => NODE_TYPE_BY_NAME.get(String(name ?? '').toLowerCase()) ?? null;

/** Engine edge kind for a Jira link type name, or null if it is not one of ours. */
export const edgeKindOfLinkType = (name) => EDGE_KIND_BY_NAME.get(String(name ?? '').toLowerCase()) ?? null;

/** Confluence space key for a project's design documents, e.g. AUR -> AURDESIGN. */
export const designSpaceKey = (projectKey) => `${projectKey}DESIGN`;
