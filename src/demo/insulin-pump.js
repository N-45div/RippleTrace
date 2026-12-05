// Demo traceability graph for a fictional insulin pump ("Aurora Pump",
// controller software, IEC 62304 safety class C). The install provisioner
// turns this into Jira work items, links and Confluence pages, and the tests
// use it as their fixture.
//
// It contains two deliberate gaps for the gaps view to find:
//   - SRS-8 (log retention) has no verifying test.
//   - RC-5 (dose confirmation) has no test of its effectiveness as a risk control.

import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';

export const PEOPLE = Object.freeze({
  priya: { displayName: 'Priya Raman', role: 'Software Lead' },
  sam: { displayName: 'Sam Okafor', role: 'Firmware Engineer' },
  marco: { displayName: 'Marco Rossi', role: 'Verification Engineer' },
  lena: { displayName: 'Lena Weber', role: 'Risk Manager' },
  aiko: { displayName: 'Aiko Tanaka', role: 'UX Engineer' },
});

const n = (key, type, title, owner, description) => ({
  key,
  type,
  title,
  owner: PEOPLE[owner],
  description,
});

export const NODES = Object.freeze([
  // Change request
  n('CR-1', T.CHANGE_REQUEST, 'Raise maximum single bolus from 25 U to 30 U', 'priya',
    'Clinical feedback: patients with high insulin resistance need single boluses above 25 U. Proposal: raise the hard limit to 30 U.'),

  // System requirements
  n('SYS-1', T.REQUIREMENT, 'The pump shall deliver bolus doses within configured safety limits', 'priya',
    'Top-level dosing requirement.'),
  n('SYS-2', T.REQUIREMENT, 'The pump shall detect insulin delivery failures', 'sam',
    'Top-level delivery monitoring requirement.'),
  n('SYS-3', T.REQUIREMENT, 'The pump shall keep a tamper-evident dosing history', 'sam',
    'Top-level record keeping requirement.'),

  // Software requirements
  n('SRS-1', T.REQUIREMENT, 'Maximum single bolus shall not exceed 25 U', 'priya',
    'The dosing module shall reject any single bolus command above 25.0 U. Rationale: bounds the worst-case overdose from one user error.'),
  n('SRS-2', T.REQUIREMENT, 'Bolus requests above the maximum shall be rejected with error E-101', 'sam',
    'Rejected requests shall leave the pump in its previous state and show error E-101.'),
  n('SRS-3', T.REQUIREMENT, 'Total daily insulin shall not exceed the configured limit (default 80 U)', 'sam',
    'Rolling 24-hour total of basal and bolus insulin.'),
  n('SRS-4', T.REQUIREMENT, 'The user shall confirm the bolus amount before delivery starts', 'aiko',
    'Confirmation screen with the amount in large type, and a cancel option.'),
  n('SRS-5', T.REQUIREMENT, 'Occlusion shall be detected before 2 U of insulin is missed', 'sam',
    'Line pressure monitoring with a detection threshold calibrated per cartridge.'),
  n('SRS-6', T.REQUIREMENT, 'The occlusion alarm shall sound at 65 dB(A) or more within 10 s of detection', 'sam',
    'Audible and vibration alarm until the user acknowledges it.'),
  n('SRS-7', T.REQUIREMENT, 'Every delivery shall be logged with timestamp, amount and CRC-32', 'sam',
    'Append-only log on internal flash.'),
  n('SRS-8', T.REQUIREMENT, 'The dosing log shall retain at least 90 days of history', 'sam',
    'Oldest entries are archived, never overwritten, before 90 days.'),
  n('SRS-9', T.REQUIREMENT, 'The bolus screen shall show the amount in at least 18 pt type', 'aiko',
    'Readability requirement from usability testing.'),
  n('SRS-10', T.REQUIREMENT, 'The bolus screen shall display the maximum allowed bolus', 'aiko',
    'Shows the current hard limit so users understand why a request was rejected.'),

  // Hazards
  n('HAZ-1', T.HAZARD, 'Insulin overdose leading to severe hypoglycaemia', 'lena',
    'Severity: catastrophic.'),
  n('HAZ-2', T.HAZARD, 'Insulin underdose leading to hyperglycaemia', 'lena',
    'Severity: serious.'),
  n('HAZ-3', T.HAZARD, 'Insulin delivery stops without the user noticing', 'lena',
    'Severity: serious.'),
  n('HAZ-4', T.HAZARD, 'Dosing history is lost or corrupted', 'lena',
    'Severity: minor. Affects clinical review of therapy.'),

  // Risk controls
  n('RC-1', T.RISK_CONTROL, 'Hard limit on single bolus size', 'lena',
    'Independent software limit checked before every bolus.'),
  n('RC-2', T.RISK_CONTROL, 'Hard limit on total daily insulin', 'lena',
    'Rolling 24-hour limit enforced by the dosing module.'),
  n('RC-3', T.RISK_CONTROL, 'Occlusion detection with audible alarm', 'lena',
    'Detects blocked delivery and alerts the user.'),
  n('RC-4', T.RISK_CONTROL, 'Checksummed, append-only dosing log', 'lena',
    'Detects corruption and prevents silent loss of history.'),
  n('RC-5', T.RISK_CONTROL, 'Explicit dose confirmation step', 'lena',
    'User must confirm the amount before any bolus.'),

  // Test cases
  n('TC-1', T.TEST_CASE, 'Bolus of exactly 25 U is delivered', 'marco', 'Boundary test at the limit.'),
  n('TC-2', T.TEST_CASE, 'Bolus of 25.05 U is rejected with E-101', 'marco', 'Boundary test just above the limit.'),
  n('TC-3', T.TEST_CASE, 'Daily total limit blocks the bolus that would exceed 80 U', 'marco', ''),
  n('TC-4', T.TEST_CASE, 'Confirmation screen appears and cancel aborts delivery', 'marco', ''),
  n('TC-5', T.TEST_CASE, 'Occlusion detected at 1.5 U of missed delivery', 'marco', ''),
  n('TC-6', T.TEST_CASE, 'Alarm loudness and latency measured in an anechoic chamber', 'marco', ''),
  n('TC-7', T.TEST_CASE, 'A flipped bit in a log entry is detected by the CRC', 'marco', ''),
  n('TC-8', T.TEST_CASE, 'End-to-end occlusion alarm with a blocked cannula', 'marco', 'Risk control effectiveness test for RC-3.'),
  n('TC-9', T.TEST_CASE, 'Fault injection: corrupted dose command above the limit is blocked', 'marco',
    'Risk control effectiveness test for RC-1.'),
  n('TC-10', T.TEST_CASE, 'Bolus amount type size check', 'marco', ''),
  n('TC-11', T.TEST_CASE, 'Bolus screen shows the current maximum', 'marco', ''),
  n('TC-12', T.TEST_CASE, 'Daily limit holds across a time zone change', 'marco', 'Risk control effectiveness test for RC-2.'),
  n('TC-13', T.TEST_CASE, 'Power loss during logging leaves the log consistent', 'marco', 'Risk control effectiveness test for RC-4.'),

  // Design documents (Confluence pages)
  n('SDD-4.2', T.DESIGN_PAGE, 'SDD 4.2 Dose Limiter Design', 'priya', ''),
  n('SDD-5.1', T.DESIGN_PAGE, 'SDD 5.1 Occlusion Detection Design', 'sam', ''),
  n('SDD-6.0', T.DESIGN_PAGE, 'SDD 6.0 Dosing Log Design', 'sam', ''),
  n('UI-3', T.DESIGN_PAGE, 'UI Spec 3: Bolus Screen', 'aiko', ''),

  // Pull requests
  n('PR-182', T.PULL_REQUEST, 'dose_limiter: enforce single bolus cap', 'sam', ''),
  n('PR-190', T.PULL_REQUEST, 'ui: show maximum bolus on the bolus screen', 'aiko', ''),
  n('PR-201', T.PULL_REQUEST, 'occlusion: pressure threshold detector', 'sam', ''),
]);

const e = (from, kind, to) => ({ from, kind, to });

export const EDGES = Object.freeze([
  e('CR-1', E.CHANGES, 'SRS-1'),

  // Derivation (child derives from parent)
  e('SRS-1', E.DERIVES, 'SYS-1'),
  e('SRS-2', E.DERIVES, 'SYS-1'),
  e('SRS-3', E.DERIVES, 'SYS-1'),
  e('SRS-4', E.DERIVES, 'SYS-1'),
  e('SRS-9', E.DERIVES, 'SYS-1'),
  e('SRS-10', E.DERIVES, 'SRS-1'),
  e('SRS-5', E.DERIVES, 'SYS-2'),
  e('SRS-6', E.DERIVES, 'SYS-2'),
  e('SRS-7', E.DERIVES, 'SYS-3'),
  e('SRS-8', E.DERIVES, 'SYS-3'),

  // Requirements implement risk controls
  e('SRS-1', E.IMPLEMENTS, 'RC-1'),
  e('SRS-2', E.IMPLEMENTS, 'RC-1'),
  e('SRS-3', E.IMPLEMENTS, 'RC-2'),
  e('SRS-4', E.IMPLEMENTS, 'RC-5'),
  e('SRS-5', E.IMPLEMENTS, 'RC-3'),
  e('SRS-6', E.IMPLEMENTS, 'RC-3'),
  e('SRS-7', E.IMPLEMENTS, 'RC-4'),

  // Risk controls mitigate hazards
  e('RC-1', E.MITIGATES, 'HAZ-1'),
  e('RC-2', E.MITIGATES, 'HAZ-1'),
  e('RC-5', E.MITIGATES, 'HAZ-1'),
  e('RC-3', E.MITIGATES, 'HAZ-2'),
  e('RC-3', E.MITIGATES, 'HAZ-3'),
  e('RC-4', E.MITIGATES, 'HAZ-4'),

  // Tests verify requirements and risk controls
  e('TC-1', E.VERIFIES, 'SRS-1'),
  e('TC-2', E.VERIFIES, 'SRS-1'),
  e('TC-2', E.VERIFIES, 'SRS-2'),
  e('TC-3', E.VERIFIES, 'SRS-3'),
  e('TC-4', E.VERIFIES, 'SRS-4'),
  e('TC-5', E.VERIFIES, 'SRS-5'),
  e('TC-6', E.VERIFIES, 'SRS-6'),
  e('TC-7', E.VERIFIES, 'SRS-7'),
  e('TC-8', E.VERIFIES, 'RC-3'),
  e('TC-9', E.VERIFIES, 'RC-1'),
  e('TC-10', E.VERIFIES, 'SRS-9'),
  e('TC-11', E.VERIFIES, 'SRS-10'),
  e('TC-12', E.VERIFIES, 'RC-2'),
  e('TC-13', E.VERIFIES, 'RC-4'),

  // Design documents
  e('SDD-4.2', E.DOCUMENTS, 'SRS-1'),
  e('SDD-4.2', E.DOCUMENTS, 'SRS-2'),
  e('SDD-4.2', E.DOCUMENTS, 'SRS-3'),
  e('SDD-5.1', E.DOCUMENTS, 'SRS-5'),
  e('SDD-5.1', E.DOCUMENTS, 'SRS-6'),
  e('SDD-6.0', E.DOCUMENTS, 'SRS-7'),
  e('SDD-6.0', E.DOCUMENTS, 'SRS-8'),
  e('UI-3', E.DOCUMENTS, 'SRS-4'),
  e('UI-3', E.DOCUMENTS, 'SRS-9'),
  e('UI-3', E.DOCUMENTS, 'SRS-10'),

  // Code
  e('PR-182', E.CODES, 'SRS-1'),
  e('PR-182', E.CODES, 'SRS-2'),
  e('PR-190', E.CODES, 'SRS-10'),
  e('PR-201', E.CODES, 'SRS-5'),
]);

export const DEMO_GRAPH = Object.freeze({ nodes: NODES, edges: EDGES });
