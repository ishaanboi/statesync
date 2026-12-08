import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStorage } from '../storage.js';
import { accounts } from '../accounts.js';

test('Google callback uses the Render origin and issues a session for the returning workspace', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'statesync-google-'));
  const origin = 'https://statesync-example.onrender.com';
  const storage = await openStorage(directory);
  const store = accounts(storage, {
    RENDER_EXTERNAL_URL: origin, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret'
  });
  const server = createServer(async (req,res) => store.handle(req,res,new URL(req.url,origin),await store.user(req)));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    storage.close();
    await rm(directory,{recursive:true,force:true});
  });
  const browserFetch = globalThis.fetch;
  const get = (path,cookie='') => browserFetch('http://127.0.0.1:'+server.address().port+path,{
    redirect:'manual',headers:{Cookie:cookie}
  });
  const workspace = 'b'.repeat(32);
  const start = await get('/auth/google?workspace='+workspace);
  const authorize = new URL(start.headers.get('location'));
  const flowCookie = start.headers.getSetCookie()[0].split(';')[0];
  assert.equal(authorize.origin,'https://accounts.google.com');
  assert.equal(authorize.searchParams.get('redirect_uri'),origin+'/auth/google/callback');
  const callback = '/auth/google/callback?code=test&state='+authorize.searchParams.get('state');
  const provider = t.mock.method(globalThis,'fetch',async (url,options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const verifier = options.body.get('code_verifier');
      assert.equal(createHash('sha256').update(verifier).digest('base64url'),authorize.searchParams.get('code_challenge'));
      return Response.json({access_token:'provider-token'});
    }
    assert.equal(url,'https://openidconnect.googleapis.com/v1/userinfo');
    assert.equal(options.headers.Authorization,'Bearer provider-token');
    return Response.json({sub:'test-id',email:'judge@example.test',email_verified:true});
  });
  assert.match((await get(callback)).headers.get('location'),/authError/);
  const done = await get(callback,flowCookie);
  assert.equal(done.headers.get('location'),'/?workspace='+workspace);
  const session = done.headers.getSetCookie().find(value => value.startsWith('ss_account='));
  assert.match(session,/; Secure/);
  const account = await (await get('/api/account',session.split(';')[0])).json();
  assert.equal(account.user.email,'judge@example.test');
  assert.match((await get(callback,flowCookie)).headers.get('location'),/authError/);
  assert.equal(provider.mock.callCount(),2);
});
