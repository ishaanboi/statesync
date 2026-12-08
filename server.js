import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { body, json } from './http.js';
import { ConcurrentWorkspaceWrite, loadWorkspace } from './workspace-store.js';
import { seed, demoSeed } from './public/model.js';

import { allowRequest, openStorage } from './storage.js';
import { accounts } from './accounts.js';

const dataPath = process.env.STATESYNC_DATA_DIR || fileURLToPath(new URL('./.statesync/', import.meta.url));
const connectionString = process.env.DATABASE_URL;
const roomPath = resolve(dataPath,'workspaces');
let secret = process.env.STATESYNC_SESSION_SECRET;
if (connectionString) {
  if (!secret || !process.env.STATESYNC_DEMO_KEY) throw new Error('Set STATESYNC_SESSION_SECRET and STATESYNC_DEMO_KEY for shared deployment.');
} else {
  await mkdir(roomPath,{recursive:true});
  const secretPath = resolve(dataPath,'session-secret');
  try { await writeFile(secretPath,randomBytes(32),{flag:'wx',mode:0o600}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  secret = await readFile(secretPath);
}
const storage = await openStorage(dataPath,connectionString);
const accountStore = accounts(storage);
const passphrase = process.env.STATESYNC_DEMO_KEY || 'resume-demo';
const digest = value => createHash('sha256').update(value).digest();
const roomPattern = /^[a-f0-9]{32}$/;
const legacy = !connectionString && await loadWorkspace(resolve(dataPath, 'checkpoint.json'), seed);
const rooms = new Map();
const hour = 3600000;
const sessionAge = 7 * 24 * 3600;

async function room(id) {
  if (connectionString) return loadWorkspace(id,id === 'legacy' ? seed : demoSeed,storage);
  if (id === 'legacy') return legacy;
  if (!roomPattern.test(id)) throw new Error('Invalid workspace ID');
  if (!rooms.has(id)) rooms.set(id, loadWorkspace(resolve(roomPath, id + '.json'), demoSeed));
  return rooms.get(id);
}

function sign(value) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

function grant(req, res, id, role) {
  const expiry = Date.now() + sessionAge * 1000;
  const claims = [id, role, expiry].join('.');
  const path = id === 'legacy' ? '/api/' : '/api/w/' + id + '/';
  const secure = req.socket.encrypted || process.env.STATESYNC_SECURE_COOKIE === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie', 'ss_access=' + claims + '.' + sign(claims) + '; Path=' + path +
    '; HttpOnly; SameSite=Strict; Max-Age=' + sessionAge + secure);
}

function roleFor(req, id) {
  for (const cookie of (req.headers.cookie || '').split(/;\s*/)) {
    if (!cookie.startsWith('ss_access=')) continue;
    const [workspace, role, expiry, mac] = cookie.slice(10).split('.');
    if (workspace !== id || !['owner','editor'].includes(role) || !(Number(expiry) > Date.now()) ||
        !/^[0-9a-f]{64}$/.test(mac || '')) continue;
    if (timingSafeEqual(Buffer.from(mac,'hex'), Buffer.from(sign([id,role,expiry].join('.')),'hex'))) return role;
  }
  return null;
}

const assets = new Map(Object.entries({
  '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  '/accounts.js': ['accounts.js','text/javascript'],
  '/app.js': ['app.js', 'text/javascript'], '/model.js': ['model.js', 'text/javascript'],
  '/history.js': ['history.js', 'text/javascript'],
  '/entry-aurora.js': ['entry-aurora.js', 'text/javascript'],
  '/fonts/outfit-light.woff2': ['fonts/outfit-light.woff2', 'font/woff2'],
  '/fonts/inter-latin.woff2': ['fonts/inter-latin.woff2', 'font/woff2'],
  '/vendor/qrcode.js': ['vendor/qrcode.js', 'text/javascript'],
  '/worker.js': ['worker.js', 'text/javascript']
}));

async function handle(req, res) {
  let path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/healthz' && req.method === 'GET') {
    await storage.get('SELECT 1 AS ready');
    return json(res,200,{status:'ok'});
  }
  if (req.method === 'GET' && assets.has(path)) {
    const [name, type] = assets.get(path);
    const file = await readFile(new URL(`./public/${name}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': type.startsWith('text/') ? `${type}; charset=utf-8` : type, 'Cache-Control': 'no-cache' });
    res.end(file);
    return;
  }
  const account = await accountStore.user(req);
  const expected = req.headers['x-statesync-account'];
  if (expected && expected !== (account?.id || 'guest')) return json(res, 403, { message: 'Your sign-in changed. Reload this page.' });
  if (path.startsWith('/api/account') || path.startsWith('/auth/google')) {
    return accountStore.handle(req, res, new URL(req.url, 'http://localhost'), account, room);
  }
  if (path === '/api/workspaces' && req.method === 'POST') {
    if (!(await body(req))) return json(res, 400, { message: 'Expected a workspace request.' });
    if (!await allowRequest(storage,'create',240,hour)) return json(res, 429, { message: 'Demo creation is busy. Try again later.' });
    const id = randomBytes(16).toString('hex');
    const workspace = await room(id);
    if (!connectionString) await workspace.initialize();
    if (account) await accountStore.add(account.id, id, 'owner');
    else grant(req, res, id, 'owner');
    return json(res, 201, { workspace: id });
  }
  const join = path.match(/^\/api\/w\/([a-f0-9]{32})\/join$/);
  if (join && req.method === 'POST') {
    const data = await body(req);
    const hash = typeof data?.token === 'string' ? digest(data.token).toString('hex') : '';
    const invite = await storage.get('DELETE FROM pairing WHERE digest=? AND workspace=? AND expires>? RETURNING workspace AS id',hash,join[1],Date.now());
    if (!invite) return json(res, 410, { message: 'This invite expired or was used. Ask the first device for a new invite.' });
    if (account) await accountStore.add(account.id, invite.id, 'editor');
    else grant(req, res, invite.id, roleFor(req,invite.id) === 'owner' && !(await accountStore.owned(invite.id)) ? 'owner' : 'editor');
    return json(res, 200, { workspace: invite.id });
  }
  if (path === '/api/session' && req.method === 'POST') {
    const data = await body(req);
    if (typeof data?.key !== 'string' || !timingSafeEqual(digest(data.key), digest(passphrase))) {
      return json(res, 401, { message: 'That workspace key did not match.' });
    }
    grant(req, res, 'legacy', 'owner');
    return json(res, 200, (await room('legacy')).current());
  }
  const scoped = path.match(/^\/api\/w\/([a-f0-9]{32})(\/.*)$/);
  const id = scoped?.[1] || 'legacy';
  if (scoped) path = '/api' + scoped[2];
  const membership = await accountStore.role(account?.id,id);
  const deviceRole = roleFor(req,id);
  const guestRole = deviceRole === 'owner' && (await accountStore.owned(id)) ? null : deviceRole;
  if (scoped && path === '/api/save' && req.method === 'POST') {
    if (!account || !(await body(req))) return json(res,401,{message:'Sign in to save this workspace.'});
    if (!membership && !guestRole) return json(res,403,{message:'Open this workspace with a valid invite first.'});
    await accountStore.add(account.id,id,guestRole || membership);
    res.setHeader('Set-Cookie','ss_access=; Path=/api/w/'+id+'/; HttpOnly; SameSite=Strict; Max-Age=0');
    return json(res,200,{ok:true});
  }
  if (!['/api/checkpoint', '/api/history', '/api/history/restore', '/api/activity', '/api/invite', '/api/presence'].includes(path)) {
    return json(res, 404, { message: 'Page not found.' });
  }
  const role = membership || guestRole;
  if (!role) return json(res, 401, { message: 'Open this workspace using a new invite.' });
  res.setHeader('X-StateSync-Role', role);
  if (path === '/api/presence') {
    if (!scoped || req.method !== 'POST') return json(res,405,{message:'Method not allowed.'});
    const data = await body(req);
    if (!/^[a-f0-9]{32}$/.test(data?.session || '') || typeof data?.device !== 'string' || data.device.length > 40)
      return json(res,400,{message:'Invalid session.'});
    const now = Date.now();
    const displayName = account ? (account.display_name || account.email.split('@')[0]).slice(0,80) : 'Guest';
    const guestCredential = (req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith('ss_access='+id+'.')) || '';
    const presenceId = sign(['presence',id,data.session,account?.id || guestCredential].join(':'));
    await storage.run('DELETE FROM workspace_presence WHERE last_seen<?',now-120000);
    await storage.run(`INSERT INTO workspace_presence(workspace,session_id,display_name,picture,device,last_seen) VALUES(?,?,?,?,?,?)
      ON CONFLICT(workspace,session_id) DO UPDATE SET display_name=excluded.display_name,picture=excluded.picture,device=excluded.device,last_seen=excluded.last_seen`,
      id,presenceId,displayName,account?.picture || null,data.device.trim() || 'Device',now);
    const participants = await storage.all('SELECT session_id,display_name,picture,device,last_seen FROM workspace_presence WHERE workspace=? AND last_seen>=? ORDER BY last_seen DESC LIMIT 50',id,now-120000);
    return json(res,200,{participants:participants.map(({session_id,...person}) => ({...person,current:session_id === presenceId})),serverTime:now});
  }
  if (path === '/api/invite') {
    if (!scoped || role !== 'owner') return json(res, 403, { message: 'The device that created this demo can invite another device.' });
    if (req.method !== 'POST' || !(await body(req))) return json(res, 400, { message: 'Expected an invite request.' });
    await storage.run('DELETE FROM pairing WHERE expires<=?',Date.now());
    const token = randomBytes(32).toString('base64url');
    const expires = Date.now() + 5 * 60000;
    await storage.run('INSERT INTO pairing VALUES(?,?,?) ON CONFLICT(workspace) DO UPDATE SET digest=excluded.digest,expires=excluded.expires',id,digest(token).toString('hex'),expires);
    return json(res, 201, { token, expires });
  }
  const payload = req.method === 'GET' ? undefined : await body(req);
  for (let attempt=0; attempt<5; attempt++) {
    try { return await (await room(id)).handle(req,res,path,payload); }
    catch (error) { if (!(error instanceof ConcurrentWorkspaceWrite)) throw error; }
  }
  return json(res,503,{message:'Workspace is busy. Retry to sync your edits.'});
}

const port = Number(process.env.PORT || 3000);
const server = createServer((req, res) => {
  handle(req, res).catch(error => {
    console.error(error);
    if (!res.headersSent) json(res, 500, { message: 'The checkpoint could not be saved.' });
  });
});
server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`StateSync is listening on port ${server.address().port}`));
