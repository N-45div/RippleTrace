import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Use the installed resolver to exercise the same invocation boundary as the
// panel. Node's native ESM loader needs the CommonJS default export unwrapped.
// Only the Forge transport is fake. There is no network or app identity here.
const resolverUrl = import.meta.resolve('@forge/resolver');
const modules = new Map([
  ['@forge/resolver', `import pkg from '${resolverUrl}'; export default pkg.default;`],
  ['@forge/api', 'export const route = String.raw, user = {}; export default { asUser: () => user };'],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (!modules.has(specifier)) return next(specifier, context);
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(modules.get(specifier)) };
  },
});
const { handler } = await import('../index.js');
hooks.deregister();

test('approval failures log only the issue key and the error message', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const answer = await handler({
    call: { functionKey: 'approvePlan', payload: { siteUrl: 'invalid', spaceKey: 'PRIVATE' } },
    context: { extension: { issue: { key: 'AA-1' } } },
  }, { principal: { accountId: 'person' } });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'The page did not send a valid site URL.');
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [[{ issueKey: 'AA-1', message: answer.error }]]);
});
