// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');

function fixture() {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-make-'));
    const log = join(directory, 'docker-calls.jsonl');
    const docker = join(directory, 'docker-fake');
    mkdirSync(join(directory, 'scripts/dokimos'), { recursive: true });
    for (const name of ['Makefile', '.env.example', 'scripts/dokimos/docker-env.sh']) {
        copyFileSync(join(root, name), join(directory, name));
    }
    writeFileSync(docker, `#!${process.execPath}
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(process.env.DOCKER_TEST_LOG, JSON.stringify({ args, revision: process.env.DOKIMOS_SOURCE_REVISION }) + '\\n');
if (process.env.DOCKER_FAIL && args.join(' ').includes(process.env.DOCKER_FAIL)) process.exit(23);
if (args.includes('port')) console.log('127.0.0.1:8100');
if (args.includes('printenv')) console.log('http://localhost:8080');
`, { mode: 0o755 });
    return {
        directory,
        run(goal, { fail = '', init = true, parallel = false, envFile } = {}) {
            if (init) writeFileSync(join(directory, '.env'), 'POSTGRES_PASSWORD=unit-test-db\nDOKIMOS_ADMIN_PASSWORD=unit-test-admin\n');
            return spawnSync('make', [
                '--no-print-directory', ...(parallel ? ['-j8'] : []),
                `DOCKER=${docker}`, `COMPOSE=${docker} compose`, 'SOURCE_REVISION=unit-source', goal,
                ...(envFile ? [`ENV_FILE=${envFile}`] : []),
            ], {
                cwd: directory,
                env: { ...process.env, DOCKER_TEST_LOG: log, DOCKER_FAIL: fail },
                encoding: 'utf8',
            });
        },
        calls() {
            try { return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); }
            catch (error) { if (error.code === 'ENOENT') return []; throw error; }
        },
        actions() {
            return this.calls().filter(call => call.args[0] === 'compose' && call.args[1] === '--env-file')
                .map(call => call.args.slice(5));
        },
        clean() { rmSync(directory, { recursive: true, force: true }); },
    };
}

test('make run creates settings and starts the complete stack in order under make -j', () => {
    const f = fixture();
    try {
        const result = f.run('run', { init: false, parallel: true });
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.deepEqual(f.actions().slice(0, 6), [
            ['build', 'moodle'],
            ['build', 'app'],
            ['up', '-d', '--wait', '--wait-timeout', '180', 'db'],
            ['run', '--rm', 'setup'],
            ['up', '-d', '--wait', '--wait-timeout', '180', 'moodle', 'web', 'app'],
            ['up', '-d', 'cron'],
        ]);
        assert.ok(f.calls().some(call => call.revision === 'unit-source' && call.args.at(-1) === 'app'));
        assert.match(result.stdout, /Browser app: http:\/\/127\.0\.0\.1:8100/);
        assert.match(readFileSync(join(f.directory, '.env'), 'utf8'), /POSTGRES_PASSWORD=.+/);
    } finally { f.clean(); }
});

for (const failure of ['build moodle', 'build app', 'run --rm setup']) {
    test(`make run stops after ${failure} fails`, () => {
        const f = fixture();
        try {
            const result = f.run('run', { fail: failure });
            assert.notEqual(result.status, 0);
            const actions = f.actions().map(args => args.join(' '));
            assert.equal(actions.at(-1), failure);
            assert.ok(!actions.some(action => action.includes('moodle web app')));
        } finally { f.clean(); }
    });
}

test('make run does not install or start the app when the database wait fails', () => {
    const f = fixture();
    try {
        const result = f.run('run', { fail: '--wait-timeout 180 db' });
        assert.notEqual(result.status, 0);
        assert.equal(f.actions().at(-1).at(-1), 'db');
        assert.ok(!f.actions().some(args => args.includes('setup')));
    } finally { f.clean(); }
});

for (const goal of ['stop', 'down']) {
    test(`make ${goal} retains persistent volumes`, () => {
        const f = fixture();
        try {
            const result = f.run(goal);
            assert.equal(result.status, 0, result.stderr);
            assert.deepEqual(f.actions(), [goal === 'stop' ? ['stop'] : ['down', '--remove-orphans']]);
            assert.ok(!f.calls().some(call => call.args.includes('-v') || call.args.includes('--volumes')));
        } finally { f.clean(); }
    });
}

test('make up starts an existing installation without running setup or rebuilding', () => {
    const f = fixture();
    try {
        const result = f.run('up');
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(f.actions(), [
            ['up', '-d', '--wait', '--wait-timeout', '180', 'moodle', 'web', 'app'],
            ['up', '-d', 'cron'],
        ]);
    } finally { f.clean(); }
});

test('make run propagates health failures before presenting a successful run', () => {
    const f = fixture();
    try {
        const result = f.run('run', { fail: '/opt/dokimos/health.php' });
        assert.notEqual(result.status, 0);
        assert.ok(!f.calls().some(call => call.args.includes('port')));
        assert.doesNotMatch(result.stdout, /Moodle and the browser app are healthy/);
    } finally { f.clean(); }
});

test('missing settings and stopped Docker produce actionable errors', () => {
    const missing = fixture();
    const stopped = fixture();
    try {
        const missingResult = missing.run('up', { init: false });
        assert.notEqual(missingResult.status, 0);
        assert.match(missingResult.stderr, /make init/);
        assert.deepEqual(missing.calls(), []);
        const stoppedResult = stopped.run('up', { fail: 'info' });
        assert.notEqual(stoppedResult.status, 0);
        assert.match(stoppedResult.stderr, /Docker is not running/);
        assert.deepEqual(stopped.actions(), []);
    } finally { missing.clean(); stopped.clean(); }
});

test('make build rejects an unsafe settings filename before sending a Docker context', () => {
    const f = fixture();
    try {
        writeFileSync(join(f.directory, 'private-settings.txt'), 'POSTGRES_PASSWORD=do-not-copy-this\n');
        const result = f.run('build', { envFile: 'private-settings.txt' });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Docker excludes local credentials/);
        assert.doesNotMatch(result.stdout + result.stderr, /do-not-copy-this/);
        assert.deepEqual(f.calls(), []);
    } finally { f.clean(); }
});

test('make upgrade stops writers and propagates migration failure without deleting data', () => {
    const f = fixture();
    try {
        const result = f.run('upgrade', { fail: 'run --rm setup upgrade' });
        assert.notEqual(result.status, 0);
        assert.deepEqual(f.actions(), [
            ['stop', 'cron', 'web', 'moodle', 'app'],
            ['up', '-d', '--wait', '--wait-timeout', '180', 'db'],
            ['run', '--rm', 'setup', 'upgrade'],
        ]);
        assert.ok(!f.calls().some(call => call.args.includes('-v') || call.args.includes('--volumes')));
        assert.ok(!f.actions().some(args => args.includes('build')));
    } finally { f.clean(); }
});
