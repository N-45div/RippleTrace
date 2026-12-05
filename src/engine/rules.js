import { NODE_TYPES as T, EDGE_KINDS as E } from './model.js';

// The impact rules. Read each one as: "when the walk stands on a node of type
// `at` and finds an edge of `kind`, in direction `dir`, to a node of type `to`,
// that neighbour needs `action`." `propagate` says whether the walk keeps going
// outward from the neighbour.
//
// These rules are the whole of the scoping logic. Nothing outside this table,
// and no AI, decides what is in or out of an impact set.
export const RULES = Object.freeze([
  {
    at: T.CHANGE_REQUEST, kind: E.CHANGES, dir: 'out', to: T.REQUIREMENT,
    action: 'CHANGED', propagate: true,
    why: '{to} is changed by {at}',
  },
  {
    at: T.CHANGE_REQUEST, kind: E.CHANGES, dir: 'out', to: T.RISK_CONTROL,
    action: 'CHANGED', propagate: true,
    why: '{to} is changed by {at}',
  },
  {
    at: T.REQUIREMENT, kind: E.DERIVES, dir: 'in', to: T.REQUIREMENT,
    action: 'REVIEW', propagate: true,
    why: '{to} is refined from {at} and may no longer hold',
  },
  {
    at: T.REQUIREMENT, kind: E.DERIVES, dir: 'out', to: T.REQUIREMENT,
    action: 'REVIEW', propagate: false,
    why: '{at} must still satisfy its parent {to}',
  },
  {
    at: T.REQUIREMENT, kind: E.IMPLEMENTS, dir: 'out', to: T.RISK_CONTROL,
    action: 'SAFETY', propagate: true,
    why: '{at} implements risk control {to}, so its effectiveness must be re-assessed',
  },
  {
    at: T.RISK_CONTROL, kind: E.MITIGATES, dir: 'out', to: T.HAZARD,
    action: 'SAFETY', propagate: false,
    why: 'The residual risk of {to} depends on {at}',
  },
  {
    at: T.RISK_CONTROL, kind: E.IMPLEMENTS, dir: 'in', to: T.REQUIREMENT,
    action: 'REVIEW', propagate: false,
    why: '{to} also implements {at}',
  },
  {
    at: T.REQUIREMENT, kind: E.VERIFIES, dir: 'in', to: T.TEST_CASE,
    action: 'REVERIFY', propagate: false,
    why: '{to} verifies {at}, so its last result no longer counts',
  },
  {
    at: T.RISK_CONTROL, kind: E.VERIFIES, dir: 'in', to: T.TEST_CASE,
    action: 'REVERIFY', propagate: false,
    why: '{to} verifies risk control {at}, so the effectiveness evidence must be renewed',
  },
  {
    at: T.REQUIREMENT, kind: E.DOCUMENTS, dir: 'in', to: T.DESIGN_PAGE,
    action: 'REVIEW', propagate: false,
    why: '{to} documents {at}',
  },
  {
    at: T.REQUIREMENT, kind: E.CODES, dir: 'in', to: T.PULL_REQUEST,
    action: 'CODE_REVIEW', propagate: false,
    why: '{to} implemented {at} in code',
  },
]);

export function rulesFor(atType, kind, dir, toType) {
  return RULES.filter(
    (r) => r.at === atType && r.kind === kind && r.dir === dir && r.to === toType,
  );
}
