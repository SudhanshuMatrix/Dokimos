// SPDX-License-Identifier: Apache-2.0
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function load(exec) {
    const context = { module: { exports: {} }, require: () => exec };
    vm.runInNewContext(fs.readFileSync(require.resolve('../www/dokimos.js'), 'utf8'), context);
    return context.module.exports;
}
test('forwards scoped session and policy unchanged to native start', async () => {
    const options = { sessionId: 'site:attempt', proctoring: true };
    const plugin = load((ok, fail, service, action, args) => {
        assert.equal(service, 'Dokimos'); assert.equal(action, 'start'); assert.equal(args[0], options);
        ok({ active: true, proctoring: true });
    });
    assert.equal((await plugin.start(options)).proctoring, true);
});
test('permission or camera failures reject and preserve error code', async () => {
    const plugin = load((ok, fail) => fail({ code: 'PERMISSION_DENIED', message: 'Camera permission required' }));
    await assert.rejects(plugin.start({ sessionId: 'site:1' }), { code: 'PERMISSION_DENIED' });
});
test('storage failure cannot become a successful local save', async () => {
    const plugin = load((ok, fail) => fail('Storage write failed'));
    await assert.rejects(plugin.secureSet('answer', 'private'), /Storage write failed/);
});
test('event acknowledgement is explicit and only passes supplied IDs', async () => {
    const plugin = load((ok, fail, service, action, args) => {
        assert.equal(action, 'acknowledgeEvents'); assert.equal(args[0][0], 'event-1'); ok();
    });
    await plugin.acknowledgeEvents(['event-1']);
});
test('unsubscribing releases native callback', async () => {
    const actions = [];
    const plugin = load((ok, fail, service, action) => { actions.push(action); if (action !== 'subscribe') ok(); });
    await plugin.subscribe(() => {})();
    assert.deepEqual(actions, ['subscribe', 'unsubscribe']);
});
