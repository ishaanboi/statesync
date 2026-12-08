import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { scryptSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStorage } from '../storage.js';
import { accounts } from '../accounts.js';

test('existing email account remains usable when verification service is unavailable', async t => {
  const directory=await mkdtemp(join(tmpdir(),'statesync-account-'));
  const storage=await openStorage(directory);
  const salt='legacy-test-salt', password='legacy secure password';
  await storage.run('INSERT INTO users VALUES(?,?,?,?,?,?)','legacy-user','email:legacy@example.test','legacy@example.test',salt,scryptSync(password,salt,64).toString('hex'),'recovery-digest');
  const accountStore=accounts(storage,{});
  const server=createServer(async (req,res)=>accountStore.handle(req,res,new URL(req.url,'http://localhost'),await accountStore.user(req)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await storage.close();await rm(directory,{recursive:true,force:true});});
  const post=(path,data)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await post('/api/account/login',{email:'legacy@example.test',password})).status,200);
  assert.equal((await post('/api/account/register',{email:'new@example.test',username:'new_user',password,recoveryCode:'123456'})).status,503);
  assert.equal(await storage.get('SELECT id FROM users WHERE identity=?','email:new@example.test'),undefined);
});

test('demo email restriction rejects other recipients before sending', async t => {
  const directory=await mkdtemp(join(tmpdir(),'statesync-mail-demo-'));
  const storage=await openStorage(directory);
  const accountStore=accounts(storage,{RESEND_API_KEY:'fixture',STATESYNC_MAIL_FROM:'onboarding@resend.dev',STATESYNC_DEMO_OTP_EMAIL:'owner@example.test'});
  const server=createServer(async (req,res)=>accountStore.handle(req,res,new URL(req.url,'http://localhost'),await accountStore.user(req)));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await storage.close();await rm(directory,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+server.address().port;
  const response=await fetch(url+'/api/account/code',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'other@example.test',purpose:'register'})});
  assert.equal(response.status,403);
  assert.equal((await (await fetch(url+'/api/account')).json()).mailDemo,true);
  assert.equal(await storage.get('SELECT email FROM registration_codes WHERE email=?','other@example.test'),undefined);
});
