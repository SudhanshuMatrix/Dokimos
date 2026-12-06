#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

// Same official language source as scripts/update_lang_functions.sh, pinned for reproducible tests/builds.
const repository = 'https://github.com/moodlehq/moodle-local_moodlemobileapp.git';
const revision = '98fd0fd1098cfb21df4e182436ae673fca578caa';
const config = JSON.parse(readFileSync('moodle.config.json', 'utf8'));
const index = JSON.parse(readFileSync('scripts/langindex.json', 'utf8'));
const output = resolve('src/assets/lang');
const temporary = mkdtempSync(join(tmpdir(), 'dokimos-language-packs-'));
const git = (...args) => execFileSync('git', args, { cwd: temporary, stdio: 'pipe' });
try {
    git('init', '--quiet');
    git('remote', 'add', 'origin', repository);
    git('fetch', '--quiet', '--depth=1', 'origin', revision);
    git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    if (git('rev-parse', 'HEAD').toString().trim() !== revision) {
        throw new Error('Unexpected language-pack revision.');
    }
    mkdirSync(output, { recursive: true });
    for (const language of Object.keys(config.languages)) {
        if (language === 'en') continue; // Gulp builds English from the modified product sources.
        const original = JSON.parse(readFileSync(join(temporary, `${language.replaceAll('-', '_')}.json`), 'utf8'));
        const strings = Object.fromEntries(Object.entries(original).filter(([key]) => key in index).map(([key, value]) => [
            key, typeof value === 'string' ? value.replace(/Moodle (?:App|app|Mobile|mobile)/g, 'Dokimos') : value,
        ]));
        writeFileSync(join(output, `${language}.json`), `${JSON.stringify(strings, null, 4)}\n`);
    }
    console.log(`Prepared ${Object.keys(config.languages).length - 1} official language packs at ${revision}.`);
} finally {
    rmSync(temporary, { recursive: true, force: true });
}
