import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const directory = await mkdtemp(join(tmpdir(), 'statesync-browser-'));
const server = spawn(process.execPath, ['--import','./test/mock-mail.mjs','server.js'], {
  cwd: new URL('../', import.meta.url), windowsHide: true,
  env: { ...process.env, RESEND_API_KEY:'test-key', STATESYNC_MAIL_FROM:'test@example.test', STATESYNC_DEMO_OTP_EMAIL:'', STATESYNC_TEST_MAIL_DIR:directory, DATABASE_URL: process.env.STATESYNC_TEST_DATABASE_URL || '', STATESYNC_SESSION_SECRET: 'isolated-test-secret', HOST: '127.0.0.1', PORT: '0', STATESYNC_SECURE_COOKIE: '0', STATESYNC_DEMO_KEY: 'browser-check', STATESYNC_DATA_DIR: directory }
});
let browser;

function waitForSync(page) {
  return page.waitForFunction(() => document.getElementById('status').textContent === 'Available on other devices');
}

function waitForLocalSave(page) {
  return page.waitForFunction(() => document.getElementById('status').textContent.includes('Saved on this device'));
}

try {
  const [output] = await once(server.stdout, 'data');
  const port = String(output).match(/port (\d+)/)[1];
  const origin = 'http://demo.test:' + port;
  browser = await chromium.launch({
    executablePath: process.env.STATESYNC_CHROME_PATH || undefined,
    args: ['--no-proxy-server', '--host-resolver-rules=MAP demo.test 127.0.0.1', '--unsafely-treat-insecure-origin-as-secure=' + origin]
  });
  const desktop = await browser.newContext();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const laptop = await desktop.newPage();
  const phone = await mobile.newPage();
  const loopback = await desktop.newPage();
  await loopback.goto('http://localhost:' + port);
  await loopback.locator('.product-nav a[href="/?workspaces"]').click();
  await loopback.locator('#key-entry summary').click();
  await loopback.locator('#key').fill('browser-check');
  await loopback.locator('#login .primary').click();
  await loopback.locator('#editor').waitFor();
  assert.equal(new URL(loopback.url()).search, '?shared=1');
  await loopback.goto('http://localhost:' + port + '/?workspaces');
  await loopback.reload();
  await loopback.locator('#previous-shared').click();
  await loopback.locator('#editor').waitFor();
  await loopback.goto('http://localhost:' + port);
  await loopback.locator('#home-try').click();
  await loopback.locator('#handoff-button').click();
  assert.equal(await loopback.locator('#handoff-qr').isVisible(), false);
  await loopback.locator('#phone-address').fill('https://phone.example.test');
  await loopback.getByRole('button', { name: 'Use address' }).click();
  await loopback.waitForFunction(() => document.getElementById('handoff-url').value.includes('#invite='));
  const phoneURL = new URL(await loopback.locator('#handoff-url').inputValue());
  assert.equal(phoneURL.origin, 'https://phone.example.test');
  assert.equal(phoneURL.search, new URL(loopback.url()).search);
  assert.equal(await loopback.locator('#handoff-qr').isVisible(), true);
  await loopback.close();
  console.log('Passed localhost QR using a public phone address');
  const errors = [];
  for (const page of [laptop, phone]) page.on('pageerror', error => errors.push(error.message));

  await laptop.goto(origin);
  await laptop.locator('.product-actions a').click();
  await laptop.locator('#preview-draft').fill('Forecast for July');
  await laptop.locator('#preview-resume').click();
  assert.equal(await laptop.locator('#preview-result').textContent(), 'Forecast for July');
  await laptop.getByRole('button', { name: 'Try StateSync' }).click();
  await laptop.locator('#widget-label').fill('Regional forecast');
  const workspace = laptop.url();
  await laptop.locator('#widget-label').evaluate(input => input.setSelectionRange(2, 8, 'backward'));
  await waitForSync(laptop);
  await laptop.locator('#handoff-button').click();
  await laptop.waitForFunction(() => document.getElementById('handoff-url').value.includes('#invite='));
  assert.equal(await laptop.locator('#handoff-qr').isVisible(), true);
  await phone.goto(await laptop.locator('#handoff-url').inputValue());
  await phone.locator('#join-demo').click();
  await phone.locator('#resume-open').waitFor();
  assert.match(await phone.locator('#draft-detail').innerText(), /Regional forecast/);
  await phone.locator('#resume-open').click();
  await phone.locator('#presence-list').getByText('Guest (you)').waitFor();
  await laptop.waitForFunction(() => document.querySelectorAll('#presence-list .presence-person').length === 2, null, { timeout: 20000 });
  const selection = await phone.evaluate(() => {
    const input = document.activeElement;
    return [input.id, input.selectionStart, input.selectionEnd, input.selectionDirection];
  });
  assert.deepEqual(selection, ['widget-label', 2, 8, 'backward']);
  assert.equal(await phone.locator('#widget-range').inputValue(), 'Last 90 days');
  console.log('Passed mobile pairing, draft recovery and text selection');

  await laptop.locator('#handoff-close').click();
  for (const page of [laptop, phone]) await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await desktop.setOffline(true);
  await laptop.locator('#widget-label').fill('Unsynced laptop value');
  await waitForLocalSave(laptop);
  await laptop.reload();
  await laptop.locator('#resume-open').click();
  assert.equal(await laptop.locator('#widget-label').inputValue(), 'Unsynced laptop value');
  assert.equal(await phone.locator('#widget-label').inputValue(), 'Regional forecast');
  await laptop.locator('#handoff-button').click();
  await laptop.locator('#carry-link').click();
  const carried = await laptop.locator('#handoff-url').inputValue();
  assert.match(carried, /#checkpoint=/);
  await mobile.setOffline(true);
  await phone.goto(carried);
  await phone.locator('#checkpoint-preview h3').waitFor();
  assert.match(await phone.locator('#checkpoint-preview').innerText(), /Unsynced laptop value/);
  await phone.getByRole('button', { name: 'Open in editor' }).click();
  await phone.locator('#activity').waitFor({ state: 'hidden' });
  assert.equal(await phone.locator('#widget-label').inputValue(), 'Unsynced laptop value');
  console.log('Passed disconnected reload and offline handoff between two offline browsers');

  await laptop.locator('#handoff-close').click();
  await laptop.locator('#title').fill('Laptop variant');
  await mobile.setOffline(false);
  await phone.locator('#title').fill('Phone variant');
  await waitForSync(phone);
  await desktop.setOffline(false);
  await laptop.locator('#conflict[open]').waitFor();
  await laptop.locator('input[name="title"][value="local"]').check();
  await laptop.getByRole('button', { name: 'Save choices' }).click();
  await waitForSync(laptop);
  await phone.locator('#retry').click();
  await phone.waitForFunction(() => document.getElementById('title').value === 'Laptop variant');
  console.log('Passed reconnection, conflict review and convergence');

  const other = await desktop.newPage();
  other.on('pageerror', error => errors.push(error.message));
  await other.goto(origin);
  await other.locator('#home-try').click();
  await other.locator('#widget-label').waitFor();
  assert.notEqual(other.url(), workspace);
  assert.equal(await other.locator('#title').inputValue(), 'Quarterly sales review');
  await other.locator('.brand').click();
  await other.locator('#recent-list a').filter({ hasText: 'Laptop variant' }).click();
  await other.locator('#resume-open').click();
  assert.equal(await other.locator('#title').inputValue(), 'Laptop variant');
  await desktop.setOffline(true);
  const tabs = [[laptop, 'First tab offline'], [other, 'Second tab offline']];
  for (const [page, title] of tabs) {
    await page.locator('#title').fill(title);
    await waitForLocalSave(page);
  }
  for (const [page, title] of tabs) {
    await page.reload();
    await page.locator('#resume-open').click();
    assert.equal(await page.locator('#title').inputValue(), title);
  }
  assert.deepEqual(errors, []);
  console.log('Passed private workspace isolation, recent workspaces and separate offline tab drafts');
  const accountBrowser = await browser.newContext();
  const accountPage = await accountBrowser.newPage();
  await accountPage.goto(origin);
  await accountPage.locator('#home-try').click();
  await accountPage.locator('#widget-label').fill('Account draft');
  await waitForSync(accountPage);
  const claimedURL = accountPage.url();
  await accountPage.locator('#editor-account').click();
  await accountPage.getByRole('button',{name:'Create an account',exact:true}).click();
  await accountPage.locator('#account-username').fill('judge');
  await accountPage.locator('#account-email').fill('judge@example.test');
  await accountPage.locator('#account-password').fill('example passphrase for test');
  await accountPage.locator('#mail-code').click();
  await accountPage.getByText('Check your inbox for a code.', {exact:false}).waitFor();
  await accountPage.locator('#recovery-input').fill(await readFile(join(directory,'otp-judge@example.test'),'utf8'));
  await accountPage.locator('#account-submit').click();
  await accountPage.locator('.account-library-link').waitFor();
  const recoveryCode = await accountPage.locator('#recovery-output input').inputValue();
  assert.ok(recoveryCode.length > 30);
  await accountPage.locator('#account-logout').click();
  await accountPage.waitForURL('**/?workspaces');
  await accountPage.goto(claimedURL);
  await accountPage.locator('#entry-title').waitFor();
  assert.equal(await accountPage.locator('#resume').isVisible(), false);
  const nextDevice = await browser.newPage();
  await nextDevice.goto(origin+'/?workspaces');
  await nextDevice.locator('#entry-account').click();
  await nextDevice.locator('#account-email').fill('judge');
  await nextDevice.locator('#account-password').fill('example passphrase for test');
  await nextDevice.locator('#account-submit').click();
  await nextDevice.waitForURL('**/?library');
  await nextDevice.locator('.library-item').click();
  await nextDevice.locator('#resume-open').click();
  assert.equal(await nextDevice.locator('#widget-label').inputValue(),'Account draft');
  const reset = await nextDevice.request.post('http://127.0.0.1:'+port+'/api/account/reset',{data:{email:'judge@example.test',password:'replacement password',recoveryCode}});
  assert.equal(reset.status(),200);
  assert.equal((await nextDevice.request.post('http://127.0.0.1:'+port+'/api/account/reset',{data:{email:'judge@example.test',password:'replacement password',recoveryCode}})).status(),403);
  console.log('Passed guest conversion, logout isolation, account recovery and second-device resume');
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  await rm(directory, { recursive: true, force: true });
}
