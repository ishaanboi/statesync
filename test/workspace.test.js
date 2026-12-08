import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { clientAddress } from '../http.js';
import { openStorage, allowRequest } from '../storage.js';
import { encodeCarry, decodeCarry, demoSeed, seed, validState, merge } from '../public/model.js';

test('rate limits isolate clients and ignore untrusted forwarded headers', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'statesync-rate-'));
  const store = await openStorage(directory);
  t.after(async () => { await store.close(); await rm(directory, {recursive:true,force:true}); });
  const request={socket:{remoteAddress:'192.0.2.1'},headers:{'cf-connecting-ip':'198.51.100.4'}};
  assert.equal(clientAddress(request,{}),'192.0.2.1');
  assert.equal(clientAddress(request,{RENDER:'true'}),'198.51.100.4');
  request.headers['cf-connecting-ip']='invalid,198.51.100.4';
  assert.equal(clientAddress(request,{RENDER:'true'}),'192.0.2.1');
  for (let i=0;i<240;i++) assert.equal(await allowRequest(store,'create:client-a',240,3600000),true);
  assert.equal(await allowRequest(store,'create:client-a',240,3600000),false);
  assert.equal(await allowRequest(store,'create:client-b',240,3600000),true);
});

test('portable checkpoint preserves Unicode drafts and text selections', () => {
  const state = { ...demoSeed, title: 'Q4 · भारत', draftOrders: '', draftConversion: '📊' };
  assert.deepEqual(decodeCarry(encodeCarry(state)), state);
  assert.throws(() => decodeCarry('junk'));
  assert.throws(() => decodeCarry(encodeCarry({ ...state, selected: 'unknown' })));
  assert.equal(validState({ ...state, textSelection: { field: 'title', start: -1, end: 4 } }), false);
  const { textSelection, ...old } = state;
  assert.equal(validState(old), true);
});

test('field merge retains independent edits and surfaces competing draft values', () => {
  const local = { ...seed, title: 'My dashboard', draftOrders: 'Regional', selected: 'orders' };
  const remote = { ...seed, adjustment: '42', draftOrders: 'Weekly' };
  const result = merge(seed, local, remote);
  assert.equal(result.state.title, local.title);
  assert.equal(result.state.adjustment, remote.adjustment);
  assert.equal(result.state.selected, 'orders');
  assert.deepEqual(result.conflicts, [{ key: 'draftOrders', local: 'Regional', remote: 'Weekly', base: null }]);
});

test('workspace isolation, owner permissions, one-use pairing and durable resume', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'statesync-test-'));
  let processHandle;
  let origin;
  async function start() {
    processHandle = spawn(process.execPath, ['--import','./test/mock-mail.mjs','server.js'], {
      cwd: new URL('../', import.meta.url), windowsHide: true,
      env: { ...process.env, RESEND_API_KEY:'test-key', STATESYNC_MAIL_FROM:'test@example.test', STATESYNC_DEMO_OTP_EMAIL:'', STATESYNC_TEST_MAIL_DIR:directory, DATABASE_URL: process.env.STATESYNC_TEST_DATABASE_URL || '', STATESYNC_SESSION_SECRET: 'isolated-test-secret', HOST: '127.0.0.1', PORT: '0', STATESYNC_DATA_DIR: directory, STATESYNC_DEMO_KEY: 'test-key' }
    });
    const lines = createInterface({ input: processHandle.stdout });
    const [line] = await once(lines, 'line');
    lines.close();
    origin = 'http://127.0.0.1:' + line.match(/port (\d+)/)[1];
  }
  async function stop() {
    if (!processHandle || processHandle.exitCode !== null) return;
    const exited = once(processHandle, 'exit');
    processHandle.kill();
    await exited;
    processHandle = null;
  }
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const call = (path, method = 'GET', data, cookie) => fetch(origin + path, {
    method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const cookie = response => response.headers.get('set-cookie').split(';')[0];
  const create = async () => {
    const response = await call('/api/workspaces', 'POST', {});
    assert.equal(response.status, 201);
    return { path: '/api/w/' + (await response.json()).workspace, owner: cookie(response) };
  };
  const a = await create();
  const b = await create();
  assert.equal((await call(a.path + '/checkpoint', 'GET', undefined, b.owner)).status, 401);
  const invite = async () => (await (await call(a.path + '/invite', 'POST', {}, a.owner)).json()).token;
  const replaced = await invite();
  const token = await invite();
  assert.equal((await call(a.path + '/join', 'POST', { token: replaced })).status, 410);
  assert.equal((await call(b.path + '/join', 'POST', { token })).status, 410);
  const attempts = await Promise.all([1, 2].map(() => call(a.path + '/join', 'POST', { token })));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 410]);
  let editor = cookie(attempts.find(r => r.ok));
  assert.equal((await call(a.path + '/invite', 'POST', {}, editor)).status, 403);
  const sharedSession = 'a'.repeat(32);
  const firstPresence = await call(a.path + '/presence', 'POST', { session: sharedSession, device: 'Owner' }, a.owner);
  assert.equal(firstPresence.status, 200);
  const secondPresence = await call(a.path + '/presence', 'POST', { session: sharedSession, device: 'Editor' }, editor);
  const people = (await secondPresence.json()).participants;
  assert.equal(people.length, 2);
  assert.equal(people.filter(person => person.current).length, 1);
  assert.ok(people.every(person => !('session_id' in person)));
  assert.deepEqual(people.map(person => person.device).sort(), ['Editor','Owner']);
  for (let i = 0; i < 21; i++) await call('/api/account/login','POST',{email:'blocked@example.test',password:'x'});
  assert.equal((await call('/api/account/code','POST',{email:'unblocked@example.test',purpose:'register'})).status,200);
  const otp=await readFile(join(directory,'otp-unblocked@example.test'),'utf8');
  assert.equal((await call('/api/account/register','POST',{email:'unblocked@example.test',username:'unblocked',password:'long enough password',recoveryCode:otp==='000000'?'000001':'000000'})).status,403);
  const other = await call('/api/account/register','POST',{email:'unblocked@example.test',username:'unblocked',password:'long enough password',recoveryCode:otp});
  assert.equal(other.status, 200);
  assert.equal((await call('/api/account/register','POST',{email:'unblocked@example.test',username:'another',password:'long enough password',recoveryCode:otp})).status,403);
  assert.equal((await call('/api/account/code','POST',{email:'bad@example.test',purpose:'register'})).status,200);
  const lockedOtp=await readFile(join(directory,'otp-bad@example.test'),'utf8');
  const wrongOtp=lockedOtp==='000000'?'000001':'000000';
  for (let i=0;i<5;i++) assert.equal((await call('/api/account/register','POST',{email:'bad@example.test',username:'bad_user',password:'long enough password',recoveryCode:wrongOtp})).status,403);
  assert.equal((await call('/api/account/register','POST',{email:'bad@example.test',username:'bad_user',password:'long enough password',recoveryCode:lockedOtp})).status,403);
  const usernameLogin=await call('/api/account/login','POST',{email:'UNBLOCKED',password:'long enough password'});
  assert.equal(usernameLogin.status,200);
  assert.equal((await call('/api/account/code','POST',{email:'second@example.test',purpose:'register'})).status,200);
  const secondOtp=await readFile(join(directory,'otp-second@example.test'),'utf8');
  assert.equal((await call('/api/account/register','POST',{email:'second@example.test',username:'Unblocked',password:'long enough password',recoveryCode:secondOtp})).status,409);
  assert.equal((await call('/api/account/register','POST',{email:'second@example.test',username:'second_user',password:'long enough password',recoveryCode:secondOtp})).status,200);
  let access = await (await call(a.path + '/access','GET',undefined,a.owner)).json();
  assert.equal(access.count, 2);
  assert.equal((await call(a.path + '/access','POST',{action:'limit',max:2},a.owner)).status,200);
  const fullToken=await invite();
  assert.equal((await call(a.path + '/join','POST',{token:fullToken})).status,409);
  const guest=access.guests.find(person=>person.role==='editor');
  assert.ok(guest);
  assert.equal((await call(a.path + '/access','POST',{action:'remove',type:'guest',id:guest.id},editor)).status,403);
  assert.equal((await call(a.path + '/access','POST',{action:'remove',type:'guest',id:guest.id},a.owner)).status,200);
  assert.equal((await call(a.path + '/checkpoint','GET',undefined,editor)).status,401);
  const newJoin=await call(a.path + '/join','POST',{token:fullToken});
  assert.equal(newJoin.status,200);
  const rejoined=cookie(newJoin);
  assert.equal((await call(a.path + '/checkpoint','GET',undefined,rejoined)).status,200);
  assert.equal((await call(a.path + '/checkpoint','GET',undefined,editor)).status,401);
  editor = rejoined;
  assert.equal((await call(a.path + '/access','POST',{action:'limit',max:3},a.owner)).status,200);
  const accountCookie=cookie(other);
  const accountInvite=await invite();
  assert.equal((await call(a.path + '/join','POST',{token:accountInvite},accountCookie)).status,200);
  access=await (await call(a.path + '/access','GET',undefined,a.owner)).json();
  const member=access.accounts.find(person=>person.email==='unblocked@example.test');
  assert.ok(member);
  assert.equal((await call(a.path + '/access','POST',{action:'remove',type:'account',id:member.id},a.owner)).status,200);
  assert.equal((await call(a.path + '/save','POST',{},accountCookie)).status,403);
  assert.equal((await call(a.path + '/checkpoint','GET',undefined,accountCookie)).status,401);
  const write = { base: 0, id: '0123456789abcdef', device: 'Phone', deviceId: 'phone-123456789',
    state: { ...demoSeed, draftOrders: 'By territory' } };
  assert.equal((await call(a.path + '/checkpoint', 'PUT', write, editor)).status, 200);
  assert.equal((await (await call(a.path + '/checkpoint', 'PUT', write, editor)).json()).revision, 1);
  assert.equal((await call(a.path + '/checkpoint', 'PUT', { ...write, id: 'another-12345678' }, a.owner)).status, 409);
  assert.equal((await (await call(b.path + '/checkpoint', 'GET', undefined, b.owner)).json()).revision, 0);
  await stop();
  await start();
  const resumed = await call(a.path + '/checkpoint', 'GET', undefined, editor);
  assert.equal(resumed.headers.get('X-StateSync-Role'), 'editor');
  assert.deepEqual((await resumed.json()).state, write.state);
  const reset = { ...write, id: 'reset-123456789', base: 1, state: demoSeed, kind: 'reset' };
  assert.equal((await call(a.path + '/checkpoint', 'PUT', reset, a.owner)).status, 200);
  const restore = { id: 'restore-123456789', base: 2, source: 1, device: 'Phone', deviceId: write.deviceId };
  const restored = await (await call(a.path + '/history/restore', 'POST', restore, editor)).json();
  assert.equal(restored.revision, 3);
  assert.deepEqual(restored.state, write.state);
  const untouched = await (await call(b.path + '/history', 'GET', undefined, b.owner)).json();
  assert.equal(untouched.revision, 0);
  assert.deepEqual(untouched.checkpoints, []);
  const legacy = await call('/api/session', 'POST', { key: 'test-key' });
  assert.equal((await legacy.json()).state.title, seed.title);
  assert.equal((await call(a.path + '/history', 'GET', undefined, cookie(legacy))).status, 401);
});
