// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const helper = fileURLToPath(new URL('./docker-env.sh', import.meta.url));
const template = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
const credentialKeys = ['POSTGRES_PASSWORD', 'DOKIMOS_ADMIN_PASSWORD', 'DOKIMOS_ADMIN_EMAIL'];
const execute = promisify(execFile);

function fixture(t) {
    const cwd = mkdtempSync(join(tmpdir(), 'dokimos-env-test-'));
    writeFileSync(join(cwd, '.env.example'), template);
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    return cwd;
}

function run(cwd, args = [], env = {}) {
    return spawnSync('/bin/sh', [helper, ...args], {
        cwd, encoding: 'utf8', env: { ...process.env, ...env },
    });
}

function values(cwd, file = '.env') {
    return Object.fromEntries(readFileSync(resolve(cwd, file), 'utf8').split('\n')
        .filter(line => /^[A-Z_]+=/.test(line)).map(line => {
            const separator = line.indexOf('=');
            return [line.slice(0, separator), line.slice(separator + 1)];
        }));
}

function assertPasswords(settings) {
    assert.match(settings.POSTGRES_PASSWORD, /^[0-9a-f]{48}$/);
    assert.match(settings.DOKIMOS_ADMIN_PASSWORD, /^[A-Za-z0-9!]{52}$/);
    for (const pattern of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/]) {
        assert.match(settings.DOKIMOS_ADMIN_PASSWORD, pattern);
    }
    assert.doesNotMatch(settings.DOKIMOS_ADMIN_PASSWORD, /[\s$"'`#\\]/);
    assert.notEqual(settings.POSTGRES_PASSWORD, settings.DOKIMOS_ADMIN_PASSWORD.slice(4));
    assert.equal(settings.DOKIMOS_ADMIN_EMAIL, 'admin@example.invalid');
}

function noTemporaryFiles(cwd) {
    assert.deepEqual(readdirSync(cwd).filter(name => name.startsWith('.dokimos-env-')), []);
}

function fakeOpenSSL(cwd, body) {
    const bin = join(cwd, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'openssl'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return `${bin}:${process.env.PATH}`;
}

test('creates private local settings, safe independent passwords and preserves other defaults', t => {
    const cwd = fixture(t);
    const result = run(cwd);
    assert.equal(result.status, 0, result.stderr);
    const settings = values(cwd);
    assertPasswords(settings);
    assert.equal(statSync(join(cwd, '.env')).mode & 0o777, 0o600);
    const withoutCredentials = text => text.split('\n').filter(line =>
        !credentialKeys.some(key => line.startsWith(`${key}=`))).join('\n');
    assert.equal(withoutCredentials(readFileSync(join(cwd, '.env'), 'utf8')), withoutCredentials(template));
    assert.equal(result.stdout, '');
    for (const password of [settings.POSTGRES_PASSWORD, settings.DOKIMOS_ADMIN_PASSWORD]) {
        assert.ok(!(result.stdout + result.stderr).includes(password));
    }
    noTemporaryFiles(cwd);
});

test('repeat initialization preserves all bytes and permissions without needing OpenSSL', t => {
    const cwd = fixture(t);
    assert.equal(run(cwd).status, 0);
    const file = join(cwd, '.env');
    const before = Buffer.concat([readFileSync(file), Buffer.from('\nLOCAL_NOTE=keep this exactly\r\n')]);
    writeFileSync(file, before);
    chmodSync(file, 0o640);
    const result = run(cwd, [], { PATH: '' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(file), before);
    assert.equal(statSync(file).mode & 0o777, 0o640);
    noTemporaryFiles(cwd);
});

test('separate installations receive independently random credentials', t => {
    const first = fixture(t);
    const second = fixture(t);
    assert.equal(run(first).status, 0);
    assert.equal(run(second).status, 0);
    const a = values(first), b = values(second);
    assertPasswords(a); assertPasswords(b);
    assert.notEqual(a.POSTGRES_PASSWORD, b.POSTGRES_PASSWORD);
    assert.notEqual(a.DOKIMOS_ADMIN_PASSWORD, b.DOKIMOS_ADMIN_PASSWORD);
});

test('existing dotenv text is never executed, including substitutions and commands', t => {
    const cwd = fixture(t);
    const marker = join(cwd, 'executed');
    const text = `POSTGRES_PASSWORD=$(touch '${marker}')\nDOKIMOS_ADMIN_PASSWORD=\`touch '${marker}'\`\ntouch '${marker}'\n`;
    writeFileSync(join(cwd, '.env'), text);
    const result = run(cwd);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(cwd, '.env'), 'utf8'), text);
    assert.equal(existsSync(marker), false);
});

test('supports custom relative and absolute paths containing spaces', t => {
    const cwd = fixture(t);
    mkdirSync(join(cwd, 'local settings'));
    const relative = 'local settings/dev config.env';
    const absolute = join(cwd, 'local settings/absolute config.env');
    assert.equal(run(cwd, [relative]).status, 0);
    assert.equal(run(cwd, [absolute]).status, 0);
    assertPasswords(values(cwd, relative));
    assertPasswords(values(cwd, absolute));
    assert.equal(statSync(absolute).mode & 0o777, 0o600);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(join(cwd, 'local settings'));
});

test('rejects unsupported in-checkout filenames before reading or changing existing files', t => {
    const cwd = fixture(t);
    for (const name of ['settings.txt', 'local-settings', 'credentials.json']) {
        const file = join(cwd, name);
        const missingResult = run(cwd, [name]);
        assert.notEqual(missingResult.status, 0);
        assert.match(missingResult.stderr, /ENV_FILE must be named/);
        assert.equal(existsSync(file), false);
        const original = Buffer.from('POSTGRES_PASSWORD=keep\nDOKIMOS_ADMIN_PASSWORD=keep\n');
        writeFileSync(file, original, { mode: 0o640 });
        const existingResult = run(cwd, [file], { PATH: '' });
        assert.notEqual(existingResult.status, 0);
        assert.match(existingResult.stderr, /ENV_FILE must be named/);
        assert.deepEqual(readFileSync(file), original);
        assert.equal(statSync(file).mode & 0o777, 0o640);
    }
    noTemporaryFiles(cwd);
});

test('rejects the public .env.example template as an in-checkout credentials destination', t => {
    const cwd = fixture(t);
    const before = readFileSync(join(cwd, '.env.example'));
    const result = run(cwd, ['.env.example'], { PATH: '' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /public template/);
    assert.deepEqual(readFileSync(join(cwd, '.env.example')), before);
    mkdirSync(join(cwd, 'nested'));
    const nested = join(cwd, 'nested/.env.example');
    assert.notEqual(run(cwd, [nested]).status, 0);
    assert.equal(existsSync(nested), false);
    noTemporaryFiles(cwd);
});

test('permits arbitrary filenames outside the checkout and preserves existing external settings', t => {
    const cwd = fixture(t);
    const outside = fixture(t);
    const file = join(outside, 'external settings.txt');
    const result = run(cwd, [file]);
    assert.equal(result.status, 0, result.stderr);
    assertPasswords(values(outside, file));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const before = readFileSync(file);
    assert.equal(run(cwd, [file], { PATH: '' }).status, 0);
    assert.deepEqual(readFileSync(file), before);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(outside);
});

test('classifies destinations using physical parents across symlinks and .. components', t => {
    const cwd = fixture(t);
    const outside = fixture(t);
    symlinkSync(outside, join(cwd, 'outside link'));
    const external = 'outside link/arbitrary external name.txt';
    assert.equal(run(cwd, [external]).status, 0);
    assertPasswords(values(outside, 'arbitrary external name.txt'));
    symlinkSync(cwd, join(outside, 'inside link'));
    const internal = join(outside, 'inside link/unsafe.txt');
    assert.notEqual(run(cwd, [internal]).status, 0);
    assert.equal(existsSync(join(cwd, 'unsafe.txt')), false);
    mkdirSync(join(cwd, 'nested'));
    assert.notEqual(run(cwd, ['nested/../unsafe.txt']).status, 0);
    assert.equal(existsSync(join(cwd, 'unsafe.txt')), false);
    noTemporaryFiles(cwd);
    noTemporaryFiles(outside);
});

test('passes generated credentials to awk through its environment without secret arguments', t => {
    const cwd = fixture(t);
    const bin = join(cwd, 'bin');
    mkdirSync(bin);
    const argvFile = join(cwd, 'awk-arguments');
    const realAwk = spawnSync('/bin/sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
    assert.ok(realAwk.startsWith('/'));
    const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
    writeFileSync(join(bin, 'awk'), `#!/bin/sh\nset -eu\n[ -n "$DOKIMOS_ENV_DB_PASSWORD" ]\n[ -n "$DOKIMOS_ENV_ADMIN_PASSWORD" ]\nprintf '%s\\n' "$@" > "$DOKIMOS_TEST_ARGV"\nexec ${quote(realAwk)} "$@"\n`, { mode: 0o755 });
    const result = run(cwd, [], { PATH: `${bin}:${process.env.PATH}`, DOKIMOS_TEST_ARGV: argvFile });
    assert.equal(result.status, 0, result.stderr);
    const settings = values(cwd);
    assertPasswords(settings);
    const argumentsSeen = readFileSync(argvFile, 'utf8');
    assert.ok(!argumentsSeen.includes(settings.POSTGRES_PASSWORD));
    assert.ok(!argumentsSeen.includes(settings.DOKIMOS_ADMIN_PASSWORD));
    assert.doesNotMatch(argumentsSeen, /^-v$/m);
    assert.equal(result.stdout, '');
    noTemporaryFiles(cwd);
});

test('preserves existing regular and dangling symlinks without changing their targets', t => {
    const cwd = fixture(t);
    const target = join(cwd, 'user settings');
    writeFileSync(target, 'user-owned credentials\n');
    symlinkSync(target, join(cwd, '.env'));
    assert.equal(run(cwd).status, 0);
    assert.equal(readFileSync(target, 'utf8'), 'user-owned credentials\n');
    unlinkSync(join(cwd, '.env'));
    const missing = join(cwd, 'must not create');
    symlinkSync(missing, join(cwd, '.env'));
    assert.equal(run(cwd).status, 0);
    assert.equal(existsSync(missing), false);
});

test('concurrent initializers publish one complete file without replacing its credentials', async t => {
    const cwd = fixture(t);
    await Promise.all(Array.from({ length: 12 }, () => execute('/bin/sh', [helper], { cwd })));
    assertPasswords(values(cwd));
    const before = readFileSync(join(cwd, '.env'));
    assert.equal(run(cwd).status, 0);
    assert.deepEqual(readFileSync(join(cwd, '.env')), before);
    noTemporaryFiles(cwd);
});

test('missing OpenSSL fails descriptively without creating settings', t => {
    const cwd = fixture(t);
    const result = run(cwd, [], { PATH: '' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /OpenSSL is required/);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(cwd);
});

test('OpenSSL failures retain their nonzero status and clean temporary files', t => {
    const cwd = fixture(t);
    const result = run(cwd, [], { PATH: fakeOpenSSL(cwd, "printf 'captured-not-published'\nexit 17") });
    assert.equal(result.status, 17);
    assert.match(result.stderr, /OpenSSL failed/);
    assert.doesNotMatch(result.stdout + result.stderr, /captured-not-published/);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(cwd);
});

test('failure while generating the second password also prevents publication', t => {
    const cwd = fixture(t);
    const count = join(cwd, 'openssl-called');
    const path = fakeOpenSSL(cwd, 'if [ -f "$DOKIMOS_TEST_COUNT" ]; then exit 23; fi\n: > "$DOKIMOS_TEST_COUNT"\nprintf "%048d\\n" 0');
    const result = run(cwd, [], { PATH: path, DOKIMOS_TEST_COUNT: count });
    assert.equal(result.status, 23);
    assert.match(result.stderr, /administrator password/);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(cwd);
});

test('unsafe, non-hex or truncated random output fails closed', t => {
    for (const output of ['unsafe$token', ':'.repeat(48), 'a'.repeat(47)]) {
        const cwd = fixture(t);
        const result = run(cwd, [], { PATH: fakeOpenSSL(cwd, `printf '${output}\\n'`) });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /invalid random token/);
        assert.equal(existsSync(join(cwd, '.env')), false);
        noTemporaryFiles(cwd);
    }
});

test('missing and malformed templates fail without publishing a partial environment file', t => {
    const cwd = fixture(t);
    unlinkSync(join(cwd, '.env.example'));
    assert.notEqual(run(cwd).status, 0);
    assert.equal(existsSync(join(cwd, '.env')), false);
    writeFileSync(join(cwd, '.env.example'), `${template}\nPOSTGRES_PASSWORD=duplicate\n`);
    assert.notEqual(run(cwd).status, 0);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(cwd);
});

test('invalid destination paths and argument counts return failures', t => {
    const cwd = fixture(t);
    assert.notEqual(run(cwd, ['missing directory/local.env']).status, 0);
    assert.notEqual(run(cwd, ['']).status, 0);
    assert.notEqual(run(cwd, ['one', 'two']).status, 0);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(cwd);
});

test('termination cleans temporary settings before any file is published', { timeout: 5000 }, async t => {
    const cwd = fixture(t);
    const ready = join(cwd, 'openssl-started');
    const path = fakeOpenSSL(cwd, 'printf ready > "$DOKIMOS_TEST_READY"\nexec /bin/sleep 30');
    const child = spawn('/bin/sh', [helper], {
        cwd, detached: true, stdio: 'ignore',
        env: { ...process.env, PATH: path, DOKIMOS_TEST_READY: ready },
    });
    const exited = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    t.after(() => {
        if (child.exitCode === null && child.signalCode === null) {
            try { process.kill(-child.pid, 'SIGTERM'); } catch { /* Already exited. */ }
        }
    });
    const deadline = Date.now() + 2000;
    while (!existsSync(ready) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(existsSync(ready), true, 'fake OpenSSL did not start');
    process.kill(-child.pid, 'SIGTERM');
    const result = await exited;
    assert.ok(result.code !== 0 || result.signal !== null);
    assert.equal(existsSync(join(cwd, '.env')), false);
    noTemporaryFiles(cwd);
});
