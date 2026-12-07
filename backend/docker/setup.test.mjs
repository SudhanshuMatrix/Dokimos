// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const setup = fileURLToPath(new URL('./setup.sh', import.meta.url));

function runSetup(t, overrides = {}) {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-setup-test-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const bin = join(directory, 'bin');
    const log = join(directory, 'php-calls.jsonl');
    mkdirSync(bin);
    writeFileSync(join(bin, 'php'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.PHP_TEST_LOG, JSON.stringify(args) + '\\n');
const stage = args.includes('--check') ? 'CHECK' : args[0].endsWith('/install.php') ? 'INSTALL' : 'CONFIGURE';
process.exit(Number(process.env['PHP_TEST_' + stage] || 0));
`, { mode: 0o755 });
    const env = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        PHP_TEST_LOG: log,
        PHP_TEST_CHECK: '0',
        PHP_TEST_INSTALL: '0',
        PHP_TEST_CONFIGURE: '0',
        ...overrides,
    };
    // Repeat setup must work after the documented removal of bootstrap secrets.
    delete env.DOKIMOS_ADMIN_PASSWORD;
    delete env.DOKIMOS_ADMIN_EMAIL;
    const result = spawnSync('sh', [setup], { env, encoding: 'utf8' });
    const calls = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    return { ...result, calls };
}

test('an installed site is left unchanged without bootstrap credentials', t => {
    const result = runSetup(t);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.calls, [['/opt/dokimos/install.php', '--check']]);
    assert.match(result.stdout, /already installed/);
});

test('an empty database is installed and configured in order', t => {
    const result = runSetup(t, { PHP_TEST_CHECK: '1' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.calls, [
        ['/opt/dokimos/install.php', '--check'],
        ['/opt/dokimos/install.php'],
        ['/opt/dokimos/configure.php'],
    ]);
});

test('a failed database check prevents installation', t => {
    const result = runSetup(t, { PHP_TEST_CHECK: '2' });
    assert.equal(result.status, 2);
    assert.deepEqual(result.calls, [['/opt/dokimos/install.php', '--check']]);
});

test('an unexpected check error is propagated unchanged', t => {
    const result = runSetup(t, { PHP_TEST_CHECK: '19' });
    assert.equal(result.status, 19);
    assert.deepEqual(result.calls, [['/opt/dokimos/install.php', '--check']]);
});

test('a failed installation does not run configuration', t => {
    const result = runSetup(t, { PHP_TEST_CHECK: '1', PHP_TEST_INSTALL: '7' });
    assert.equal(result.status, 7);
    assert.deepEqual(result.calls, [
        ['/opt/dokimos/install.php', '--check'],
        ['/opt/dokimos/install.php'],
    ]);
});

test('configuration failure fails setup', t => {
    const result = runSetup(t, { PHP_TEST_CHECK: '1', PHP_TEST_CONFIGURE: '8' });
    assert.equal(result.status, 8);
    assert.equal(result.calls.length, 3);
});
