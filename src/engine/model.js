// Core vocabulary for Ripple Trace: node types, edge kinds, and the actions an
// impact analysis can require. Everything the engine decides is expressed in
// these terms, so the audit record can cite them word for word.

export const RULESET_VERSION = 'ripple-rules/1.0.0';
export const RULESET_PROVENANCE = 'Key properties of the decision model are proved in Lean 4. The app is tested against that model.';

export const NODE_TYPES = Object.freeze({
  CHANGE_REQUEST: 'changeRequest',
  REQUIREMENT: 'requirement',
  RISK_CONTROL: 'riskControl',
  HAZARD: 'hazard',
  TEST_CASE: 'testCase',
  DESIGN_PAGE: 'designPage',
  PULL_REQUEST: 'pullRequest',
});

export const NODE_TYPE_LABELS = Object.freeze({
  changeRequest: 'Change Request',
  requirement: 'Requirement',
  riskControl: 'Risk Control',
  hazard: 'Hazard',
  testCase: 'Test Case',
  designPage: 'Design Document',
  pullRequest: 'Pull Request',
});

// Each edge kind has one canonical direction, "from" -> "to". A graph provider
// reports edges relative to the node it was asked about: dir 'out' when that
// node is the "from" side, dir 'in' when it is the "to" side.
export const EDGE_KINDS = Object.freeze({
  CHANGES: 'changes', //       changeRequest -> requirement
  DERIVES: 'derives', //       child requirement -> parent requirement ("derives from")
  IMPLEMENTS: 'implements', // requirement -> riskControl
  MITIGATES: 'mitigates', //   riskControl -> hazard
  VERIFIES: 'verifies', //     testCase -> requirement | riskControl
  DOCUMENTS: 'documents', //   designPage -> requirement
  CODES: 'codes', //           pullRequest -> requirement
});

export const EDGE_LABELS = Object.freeze({
  changes: { out: 'changes', in: 'is changed by' },
  derives: { out: 'derives from', in: 'is refined by' },
  implements: { out: 'implements', in: 'is implemented by' },
  mitigates: { out: 'mitigates', in: 'is mitigated by' },
  verifies: { out: 'verifies', in: 'is verified by' },
  documents: { out: 'documents', in: 'is documented in' },
  codes: { out: 'implements in code', in: 'is implemented in code by' },
});

// Actions, strongest first. When several paths reach the same item, the
// strongest action wins.
export const ACTIONS = Object.freeze({
  CHANGED: {
    id: 'CHANGED',
    severity: 5,
    label: 'Changed',
    taskVerb: null,
    reference: 'IEC 62304 §8.2 (change control)',
  },
  SAFETY: {
    id: 'SAFETY',
    severity: 4,
    label: 'Safety re-assessment',
    taskVerb: 'Re-assess risk',
    reference: 'IEC 62304 §7.4 (risk management of software changes)',
  },
  REVERIFY: {
    id: 'REVERIFY',
    severity: 3,
    label: 'Re-verify',
    taskVerb: 'Re-verify',
    reference: 'IEC 62304 §8.2 (change control: verify changes)',
  },
  CODE_REVIEW: {
    id: 'CODE_REVIEW',
    severity: 2,
    label: 'Code review',
    taskVerb: 'Review code',
    reference: 'IEC 62304 §8.2 (change control: implement changes)',
  },
  REVIEW: {
    id: 'REVIEW',
    severity: 1,
    label: 'Re-review',
    taskVerb: 'Re-review',
    reference: 'IEC 62304 §8.2 (change control)',
  },
});

export function actionById(id) {
  const action = ACTIONS[id];
  if (!action) throw new Error(`Unknown action: ${id}`);
  return action;
}
