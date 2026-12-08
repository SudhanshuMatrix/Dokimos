#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const output = resolve('dist/web-screenshots');
const diagnosticsDirectory = resolve('dist/screenshot-diagnostics');
const fixtureFile = process.env.DOKIMOS_SCREENSHOT_FIXTURE || '/tmp/dokimos-screenshot-fixture.json';
const app = process.env.DOKIMOS_TEST_APP_URL || 'http://localhost:8100';
const desktop = { width: 1440, height: 1000 };
const mobile = { width: 412, height: 915 };
let fixture;
try { fixture = JSON.parse(await readFile(fixtureFile, 'utf8')); }
catch { throw new Error('The private screenshot fixture is missing or invalid.'); }
assert.ok(fixture.moodleUrl && fixture.student?.username && fixture.student?.password &&
    fixture.teacher?.username && fixture.teacher?.password && fixture.quizName,
'The private screenshot fixture must contain the synthetic student/teacher accounts and quiz name');
const secrets = [fixture.student.password, fixture.teacher.password, process.env.POSTGRES_PASSWORD,
    process.env.DOKIMOS_ADMIN_PASSWORD, process.env.SCREENSHOT_PASSWORD].filter(Boolean);
const captures = [];
const failures = [];
const diagnostics = { console: [], pageErrors: [], requestFailures: [], httpErrors: [] };
let browser;
let studentPage;
let teacherPage;
let lockReceipt;
let sourceRevision = process.env.DOKIMOS_SOURCE_REVISION || 'unknown';

function safeUrl(value) {
    try {
        const url = new URL(value);
        return `${url.origin}${url.pathname}`;
    } catch { return '[invalid URL]'; }
}

function safeText(value, maximum = 8000) {
    let result = String(value).replace(/https?:\/\/[^\s"'<>]+/g, safeUrl);
    for (const secret of secrets) {
        result = result.replaceAll(secret, '[redacted]').replaceAll(encodeURIComponent(secret), '[redacted]');
    }
    return result.replace(/((?:password|sesskey|wstoken|privatetoken|unlocktoken|authorization)["']?\s*[:=]\s*["']?)[^\s,;&"'<>]+/gi,
        '$1[redacted]').slice(0, maximum);
}

function observe(page, section) {
    page.on('console', message => {
        diagnostics.console.push({ section, type: message.type(), message: safeText(message.text()) });
        if (diagnostics.console.length > 300) diagnostics.console.shift();
    });
    page.on('pageerror', error => diagnostics.pageErrors.push({ section, message: safeText(error.message) }));
    page.on('requestfailed', request => diagnostics.requestFailures.push({ section,
        url: safeUrl(request.url()), error: safeText(request.failure()?.errorText || 'Request failed') }));
    page.on('response', response => {
        if (response.status() >= 400) diagnostics.httpErrors.push({ section,
            url: safeUrl(response.url()), status: response.status() });
    });
}

async function settle(page) {
    await page.locator('ion-loading:visible').waitFor({ state: 'hidden', timeout: 30000 }).catch(() => undefined);
    await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].filter(image => image.getClientRects().length && !image.complete).map(image =>
            new Promise(resolve => {
                const done = () => {
                    image.removeEventListener('load', done);
                    image.removeEventListener('error', done);
                    resolve();
                };
                image.addEventListener('load', done, { once: true });
                image.addEventListener('error', done, { once: true });
                setTimeout(done, 3000);
            })));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
}

async function capture(page, file, caption, section, fullPage = false) {
    await settle(page);
    await page.screenshot({ path: join(output, file), fullPage, animations: 'disabled', timeout: 20000 });
    captures.push({ file, caption, section, viewport: page.viewportSize(), fullPage });
    console.log(`Captured ${file}`);
}

async function failureArtifacts(page, section, error) {
    const failure = { section, message: safeText(error?.message || error) };
    failures.push(failure);
    console.error(`Screenshot section failed: ${section}: ${failure.message}`);
    if (!page || page.isClosed()) return;
    try {
        failure.url = safeUrl(page.url());
        failure.visibleUi = safeText(await page.locator('body').innerText({ timeout: 5000 }), 14000);
        const summary = JSON.stringify({ failure,
            pageErrors: diagnostics.pageErrors.filter(record => record.section === section).slice(-10),
            console: diagnostics.console.filter(record => record.section === section).slice(-20),
            requestFailures: diagnostics.requestFailures.filter(record => record.section === section).slice(-15),
            httpErrors: diagnostics.httpErrors.filter(record => record.section === section).slice(-15),
        }, null, 2);
        console.error(summary.slice(0, 30000));
        const html = await page.evaluate(() => {
            const clone = document.documentElement.cloneNode(true);
            clone.querySelectorAll('script,style').forEach(element => element.remove());
            clone.querySelectorAll('input').forEach(input => input.removeAttribute('value'));
            clone.querySelectorAll('textarea').forEach(input => { input.textContent = ''; });
            return clone.outerHTML;
        });
        await writeFile(join(diagnosticsDirectory, `${section}.html`), safeText(html, 600000));
        await page.screenshot({ path: join(diagnosticsDirectory, `${section}.png`), timeout: 10000 });
    } catch (artifactError) {
        diagnostics.pageErrors.push({ section, message: safeText(artifactError.message) });
    }
}

async function fillIonic(page, selector, value) {
    const input = page.locator(`${selector}:visible`).locator('input').first();
    await input.waitFor({ state: 'visible', timeout: 30000 });
    await input.fill(value);
    return input;
}

async function connectInstitution(page) {
    const field = await fillIonic(page, 'page-core-login-site ion-input[name="url"]', fixture.moodleUrl);
    const entered = page.locator('page-core-login-site .core-login-entered-site:visible');
    const submit = page.locator('page-core-login-site ion-button[type="submit"]:visible');
    await Promise.race([
        entered.waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined),
        submit.waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined),
    ]);
    if (await entered.isVisible()) await entered.click();
    else if (await submit.isVisible()) await submit.click();
    else await field.press('Enter');
    await page.locator('page-core-login-credentials ion-input[name="username"]:visible')
        .waitFor({ state: 'visible', timeout: 60000 });
}

async function studentFlow() {
    const context = await browser.newContext({ viewport: desktop, locale: 'en-GB', colorScheme: 'light' });
    studentPage = await context.newPage();
    observe(studentPage, 'student');
    await studentPage.goto(new URL('/login/site', app).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await studentPage.locator('page-core-login-site ion-input[name="url"]:visible')
        .waitFor({ state: 'visible', timeout: 90000 });
    const environment = await studentPage.request.get(new URL('/assets/env.json', app).href);
    if (environment.ok()) sourceRevision = (await environment.json()).build?.lastCommitHash || sourceRevision;
    await capture(studentPage, '01-institution-login-desktop.png', 'Connect Dokimos to an institution', 'student');
    await studentPage.setViewportSize(mobile);
    await capture(studentPage, '02-institution-login-mobile.png', 'Institution connection on a mobile browser', 'student');
    await studentPage.setViewportSize(desktop);
    await connectInstitution(studentPage);
    await capture(studentPage, '03-account-login-desktop.png', 'Sign in to the connected Moodle institution', 'student');
    await fillIonic(studentPage, 'page-core-login-credentials ion-input[name="username"]', fixture.student.username);
    await fillIonic(studentPage, 'page-core-login-credentials ion-input[name="password"]', fixture.student.password);
    await studentPage.locator('page-core-login-credentials .core-login-login-button:visible').click();
    const dashboard = studentPage.locator('page-dokimos-dashboard:visible');
    await dashboard.locator('article.exam-card').filter({ hasText: fixture.quizName })
        .waitFor({ state: 'visible', timeout: 90000 });
    await capture(studentPage, '04-examination-dashboard-desktop.png', 'Student examination dashboard with sample exams', 'student');
    await studentPage.setViewportSize(mobile);
    await capture(studentPage, '05-examination-dashboard-mobile.png', 'Examination dashboard on a mobile browser', 'student');
    await studentPage.setViewportSize(desktop);
    await dashboard.locator('article.exam-card').filter({ hasText: fixture.quizName })
        .getByRole('button', { name: `Instructions for ${fixture.quizName}`, exact: true }).click();
    await studentPage.locator('page-dokimos-instructions:visible').getByText('Plan your attempt', { exact: true }).waitFor();
    await capture(studentPage, '06-examination-instructions.png', 'Examination instructions and protection rules', 'student');
    await studentPage.locator('page-dokimos-instructions:visible')
        .getByRole('button', { name: 'Verify device and continue', exact: true }).click();
    const preflight = studentPage.locator('page-dokimos-preflight:visible');
    await preflight.getByText('Device and camera', { exact: true }).waitFor();
    await preflight.locator('ion-checkbox').click();
    await preflight.getByRole('button', { name: 'Run device check', exact: true }).click();
    await preflight.getByText('Device check passed', { exact: true }).waitFor({ timeout: 30000 });
    await capture(studentPage, '07-device-verification.png',
        'Device verification for the camera-optional sample examination', 'student');
    await preflight.getByRole('button', { name: 'Continue to examination', exact: true }).click();
    // The collapsible footer moves its buttons out of the quiz component and into ion-content.
    const start = studentPage.getByRole('button', {
        name: /^(Attempt quiz now|Start attempt|Continue your attempt)$/,
    });
    await start.waitFor({ state: 'visible', timeout: 60000 });
    await start.click();
    // Moodle's real time-limit access rule asks for confirmation before creating the attempt.
    const timeLimit = studentPage.locator(
        'ion-modal:visible page-addon-mod-quiz-preflight-modal ion-button[type="submit"]:visible',
    );
    await timeLimit.waitFor({ state: 'visible', timeout: 30000 });
    await timeLimit.click();
    const player = studentPage.locator('page-addon-mod-quiz-player:visible');
    await player.locator('form[name="addon-mod_quiz-player-form"] core-question')
        .first().waitFor({ state: 'visible', timeout: 60000 });
    await player.getByText('Protection active · three face alerts lock the test', { exact: true })
        .waitFor({ state: 'visible', timeout: 30000 });
    await capture(studentPage, '08-active-examination-player.png',
        'A real Moodle quiz attempt with Dokimos protection and server timer', 'student');

    const receipt = execFileSync('docker', ['compose', 'exec', '-T', '--user', 'www-data', '-e',
        'DOKIMOS_SCREENSHOT_DEMO=1', 'moodle', 'php', '/tmp/dokimos-screenshot-seed.php', 'lock'], {
        encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    lockReceipt = JSON.parse(receipt.trim());
    assert.equal(lockReceipt.locked, true, 'The demo lock must be enforced by the actual backend');
    await player.getByText('Test locked', { exact: true }).waitFor({ state: 'visible', timeout: 45000 });
    await player.locator('ion-input[name="dokimosunlocktoken"]:visible').waitFor();
    await capture(studentPage, '09-locked-examination-attempt.png',
        'Server-locked attempt with preserved answers and the one-use teacher code field', 'student');
}

async function teacherFlow() {
    const context = await browser.newContext({ viewport: desktop, locale: 'en-GB', colorScheme: 'light' });
    teacherPage = await context.newPage();
    observe(teacherPage, 'teacher');
    await teacherPage.goto(new URL('/login/index.php', fixture.moodleUrl).href, { waitUntil: 'domcontentloaded' });
    await teacherPage.locator('#username').waitFor({ state: 'visible', timeout: 30000 });
    await teacherPage.locator('#username').fill(fixture.teacher.username);
    await teacherPage.locator('#password').fill(fixture.teacher.password);
    await teacherPage.locator('#loginbtn').click();
    await teacherPage.waitForURL(url => !url.pathname.includes('/login/'), { timeout: 60000 });
    await teacherPage.goto(new URL('/local/dokimos/index.php', fixture.moodleUrl).href,
        { waitUntil: 'domcontentloaded' });
    await teacherPage.getByText(fixture.quizName, { exact: false }).first().waitFor({ timeout: 30000 });
    await capture(teacherPage, '10-teacher-examination-workspace.png', 'Teacher examination management workspace', 'teacher', true);
    await teacherPage.goto(fixture.teacherPolicyUrl, { waitUntil: 'domcontentloaded' });
    await teacherPage.locator('#id_enabled').waitFor({ state: 'visible', timeout: 30000 });
    await capture(teacherPage, '11-teacher-proctoring-policy.png', 'Creator attribution and examination protection policy', 'teacher', true);
    await teacherPage.goto(fixture.teacherReviewUrl, { waitUntil: 'domcontentloaded' });
    await teacherPage.locator('table.generaltable').first().waitFor({ state: 'visible', timeout: 30000 });
    await capture(teacherPage, '12-teacher-live-session-review.png', 'Teacher session monitoring and activity review', 'teacher', true);
    assert.ok(lockReceipt?.teacherUnlockUrl, 'A real locked student session is required for the teacher unlock screen');
    await teacherPage.goto(lockReceipt.teacherUnlockUrl, { waitUntil: 'domcontentloaded' });
    await teacherPage.getByRole('button', { name: 'Generate a new one-use code', exact: true })
        .waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await teacherPage.locator('#dokimos-unlock-token').inputValue(), '');
    await capture(teacherPage, '13-teacher-one-use-unlock-controls.png',
        'Creator-only one-use code controls before generating a secret', 'teacher', true);
}

await mkdir(output, { recursive: true });
await mkdir(diagnosticsDirectory, { recursive: true });
try {
    const { chromium } = require('playwright');
    browser = await chromium.launch({ channel: 'chrome', headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream'] });
    try { await studentFlow(); }
    catch (error) { await failureArtifacts(studentPage, 'student', error); }
    try { await teacherFlow(); }
    catch (error) { await failureArtifacts(teacherPage, 'teacher', error); }
} catch (error) {
    await failureArtifacts(undefined, 'browser-startup', error);
} finally {
    await writeFile(join(output, 'index.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(),
        application: 'Dokimos', sourceRevision, syntheticDemoData: true, captures,
        complete: failures.length === 0 }, null, 2)}\n`);
    await writeFile(join(diagnosticsDirectory, 'capture-diagnostics.json'), `${JSON.stringify({ failures, ...diagnostics }, null, 2)}\n`);
    await browser?.close();
}

if (failures.length) process.exitCode = 1;
else console.log(`Captured ${captures.length} genuine Dokimos student and teacher screenshots.`);
