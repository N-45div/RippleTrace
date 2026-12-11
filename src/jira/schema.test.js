import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeTypeOfIssueType, edgeKindOfLinkType } from './schema.js';
import { NODE_TYPES as T, EDGE_KINDS as E } from '../engine/model.js';

// Regression: the live site already had a "Change request" work type, which
// setup reused. An exact-name lookup then treated every change request as
// "not part of the traceability model".
test('work type names match case-insensitively', () => {
  assert.equal(nodeTypeOfIssueType('Change Request'), T.CHANGE_REQUEST);
  assert.equal(nodeTypeOfIssueType('Change request'), T.CHANGE_REQUEST);
  assert.equal(nodeTypeOfIssueType('TEST CASE'), T.TEST_CASE);
  assert.equal(nodeTypeOfIssueType('Bug'), null);
  assert.equal(nodeTypeOfIssueType(undefined), null);
});

test('link type names match case-insensitively', () => {
  assert.equal(edgeKindOfLinkType('Verifies'), E.VERIFIES);
  assert.equal(edgeKindOfLinkType('verifies'), E.VERIFIES);
  assert.equal(edgeKindOfLinkType('Relates'), null);
  assert.equal(edgeKindOfLinkType(null), null);
});
