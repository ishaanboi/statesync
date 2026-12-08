import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { body, json, clientAddress } from './http.js';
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
const accountStore = accounts(storage,process.env,secret);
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

function grant(req, res, id, role, credential) {
  const expiry = Date.now() + sessionAge * 1000;
  const claims = [id, role, expiry, ...(credential ? [credential] : [])].join('.');
  const path = id === 'legacy' ? '/api/' : '/api/w/' + id + '/';
  const secure = req.socket.encrypted || process.env.STATESYNC_SECURE_COOKIE === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie', 'ss_access=' + claims + '.' + sign(claims) + '; Path=' + path +
    '; HttpOnly; SameSite=Strict; Max-Age=' + sessionAge + secure);
}

function guestGrant(req, id) {
  for (const cookie of (req.headers.cookie || '').split(/;\s*/)) {
    if (!cookie.startsWith('ss_access=')) continue;
    const parts = cookie.slice(10).split('.');
    const [workspace, role, expiry] = parts;
    const mac = parts.at(-1);
    const claims = parts.slice(0,-1).join('.');
    if (![4,5].includes(parts.length) || workspace !== id || !['owner','editor'].includes(role) ||
        !(Number(expiry) > Date.now()) || !/^[0-9a-f]{64}$/.test(mac || '')) continue;
    if (timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(claims),'hex')))
      return {role,credential:digest(cookie).toString('hex')};
  }
  return null;
}
function roleFor(req,id) { return guestGrant(req,id)?.role || null; }
async function accessSummary(db,id) {
  const setting=await db.get('SELECT max_users FROM workspace_access_settings WHERE workspace=?',id);
  const accounts=await db.all('SELECT members."user" AS id,members.role,users.email,user_display_names.display_name FROM members JOIN users ON users.id=members."user" LEFT JOIN user_display_names ON user_display_names.id=users.id WHERE workspace=?',id);
  const guests=await db.all('SELECT credential AS id,role,label FROM guest_members WHERE workspace=? AND revoked=0',id);
  const recent=await db.all('SELECT presence_owners.kind,presence_owners.principal,MAX(workspace_presence.last_seen) AS last_seen FROM presence_owners JOIN workspace_presence ON workspace_presence.workspace=presence_owners.workspace AND workspace_presence.session_id=presence_owners.session_id WHERE presence_owners.workspace=? AND workspace_presence.last_seen>=? GROUP BY presence_owners.kind,presence_owners.principal',id,Date.now()-120000);
  for (const person of accounts) person.last_seen=recent.find(item=>item.kind==='account' && item.principal===person.id)?.last_seen || null;
  for (const person of guests) person.last_seen=recent.find(item=>item.kind==='guest' && item.principal===person.id)?.last_seen || null;
  return {max:setting?.max_users || null,accounts,guests,count:accounts.length+guests.length};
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
    if (!await allowRequest(storage,'create:'+digest(clientAddress(req)).toString('hex'),240,hour)) return json(res, 429, { message: 'Demo creation is busy. Try again later.' });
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
    const id=join[1];
    const existingGuest=guestGrant(req,id);
    const nonce=randomBytes(16).toString('hex');
    const expiry=Date.now()+sessionAge*1000;
    const claims=[id,'editor',expiry,nonce].join('.');
    const guestCookie='ss_access='+claims+'.'+sign(claims);
    const guestId=digest(guestCookie).toString('hex');
    const outcome=await storage.transaction(async db=>{
      const invite=await db.get('SELECT workspace FROM pairing WHERE digest=? AND workspace=? AND expires>?',hash,id,Date.now());
      if (!invite) return 'expired';
      const summary=await accessSummary(db,id);
      const already=account && summary.accounts.some(member=>member.id===account.id);
      if (!already && summary.max && summary.count>=summary.max) return 'full';
      if (account) {
        await db.run('INSERT INTO members VALUES(?,?,?) ON CONFLICT("user",workspace) DO NOTHING',account.id,id,'editor');
        if (existingGuest) await db.run('UPDATE guest_members SET revoked=1 WHERE workspace=? AND credential=?',id,existingGuest.credential);
      } else await db.run('INSERT INTO guest_members(workspace,credential,role,label,revoked) VALUES(?,?,?,?,0)',id,guestId,'editor','Guest');
      const consumed=await db.run('DELETE FROM pairing WHERE digest=? AND workspace=?',hash,id);
      if (!consumed.changes) throw new Error('Invite already used');
      return 'joined';
    },id);
    if (outcome==='expired') return json(res,410,{message:'This invite expired or was used. Ask the first device for a new invite.'});
    if (outcome==='full') return json(res,409,{message:'This workspace is full. Ask the host to increase the limit.'});
    if (!account) {
      const secure=req.socket.encrypted || process.env.STATESYNC_SECURE_COOKIE==='1' ? '; Secure' : '';
      res.setHeader('Set-Cookie',guestCookie+'; Path=/api/w/'+id+'/; HttpOnly; SameSite=Strict; Max-Age='+sessionAge+secure);
    }
    return json(res,200,{workspace:id});
  }
  if (path === '/api/session' && req.method === 'POST') {
    if (!await allowRequest(storage,'legacy:'+digest(clientAddress(req)).toString('hex'),20,60000)) return json(res,429,{message:'Too many attempts. Try again later.'});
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
  const guest = guestGrant(req,id);
  let guestRole = null;
  if (guest && scoped) {
    let record=await storage.get('SELECT role,revoked FROM guest_members WHERE workspace=? AND credential=?',id,guest.credential);
    if (!record && !(guest.role==='owner' && await accountStore.owned(id))) {
      await storage.run('INSERT INTO guest_members(workspace,credential,role,label,revoked) VALUES(?,?,?,?,0) ON CONFLICT(workspace,credential) DO NOTHING',id,guest.credential,guest.role,'Guest');
      record=await storage.get('SELECT role,revoked FROM guest_members WHERE workspace=? AND credential=?',id,guest.credential);
    }
    if (record && !record.revoked && !(record.role==='owner' && await accountStore.owned(id))) guestRole=record.role;
  } else if (guest && !scoped) guestRole=guest.role;
  if (scoped && path === '/api/save' && req.method === 'POST') {
    if (!account || !(await body(req))) return json(res,401,{message:'Sign in to save this workspace.'});
    const saved = await storage.transaction(async db=>{
      const currentMember=await db.get('SELECT role FROM members WHERE "user"=? AND workspace=?',account.id,id);
      const currentGuest=guest && await db.get('SELECT role,revoked FROM guest_members WHERE workspace=? AND credential=?',id,guest.credential);
      const currentOwner=await db.get('SELECT 1 AS found FROM members WHERE workspace=? AND role=?',id,'owner');
      const validGuest=currentGuest && !currentGuest.revoked && !(currentGuest.role==='owner' && currentOwner);
      if (!currentMember && !validGuest) return false;
      const nextRole=validGuest ? currentGuest.role : currentMember.role;
      await db.run(`INSERT INTO members VALUES(?,?,?) ON CONFLICT("user",workspace) DO UPDATE SET role=CASE WHEN excluded.role='owner' THEN 'owner' ELSE members.role END`,account.id,id,nextRole);
      if (guest) await db.run('UPDATE guest_members SET revoked=1 WHERE workspace=? AND credential=?',id,guest.credential);
      return true;
    },id);
    if (!saved) return json(res,403,{message:'Open this workspace with a valid invite first.'});
    res.setHeader('Set-Cookie','ss_access=; Path=/api/w/'+id+'/; HttpOnly; SameSite=Strict; Max-Age=0');
    return json(res,200,{ok:true});
  }
  if (!['/api/checkpoint', '/api/history', '/api/history/restore', '/api/activity', '/api/invite', '/api/presence', '/api/access'].includes(path)) {
    return json(res, 404, { message: 'Page not found.' });
  }
  const role = membership || guestRole;
  if (!role) return json(res, 401, { message: 'Open this workspace using a new invite.' });
  res.setHeader('X-StateSync-Role', role);
  if (path === '/api/access') {
    if (!scoped || role!=='owner') return json(res,403,{message:'Only the workspace owner can manage access.'});
    if (req.method==='GET') {
      const summary=await accessSummary(storage,id);
      return json(res,200,{...summary,accounts:summary.accounts.map(member=>({...member,label:member.display_name || member.email.split('@')[0]}))});
    }
    if (req.method!=='POST') return json(res,405,{message:'Method not allowed.'});
    const data=await body(req);
    if (data?.action==='limit') {
      if (data.max!==null && (!Number.isInteger(data.max) || data.max<1 || data.max>100)) return json(res,400,{message:'Choose a limit from 1 to 100, or no limit.'});
      const ok=await storage.transaction(async db=>{
        const summary=await accessSummary(db,id);
        if (data.max!==null && data.max<summary.count) return false;
        await db.run('INSERT INTO workspace_access_settings VALUES(?,?) ON CONFLICT(workspace) DO UPDATE SET max_users=excluded.max_users',id,data.max);
        return true;
      },id);
      return ok ? json(res,200,{ok:true}) : json(res,409,{message:'The limit cannot be below the current participant count.'});
    }
    if (data?.action==='remove' && ['account','guest'].includes(data.type) && typeof data.id==='string') {
      const removed=await storage.transaction(async db=>{
        const result=data.type==='account'
          ? await db.run('DELETE FROM members WHERE workspace=? AND "user"=? AND role<>?',id,data.id,'owner')
          : await db.run('UPDATE guest_members SET revoked=1 WHERE workspace=? AND credential=? AND role<>?',id,data.id,'owner');
        if (result.changes) {
          await db.run('DELETE FROM workspace_presence WHERE workspace=? AND session_id IN (SELECT session_id FROM presence_owners WHERE workspace=? AND kind=? AND principal=?)',id,id,data.type,data.id);
          await db.run('DELETE FROM presence_owners WHERE workspace=? AND kind=? AND principal=?',id,data.type,data.id);
        }
        return result.changes;
      },id);
      return removed ? json(res,200,{ok:true}) : json(res,404,{message:'Participant not found.'});
    }
    return json(res,400,{message:'Invalid access request.'});
  }
  if (path === '/api/presence') {
    if (!scoped || req.method !== 'POST') return json(res,405,{message:'Method not allowed.'});
    const data = await body(req);
    if (!/^[a-f0-9]{32}$/.test(data?.session || '') || typeof data?.device !== 'string' || data.device.length > 40)
      return json(res,400,{message:'Invalid session.'});
    const now = Date.now();
    const displayName = account ? (account.display_name || account.email.split('@')[0]).slice(0,80) : 'Guest';
    const guestCredential = (req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith('ss_access='+id+'.')) || '';
    const presenceId = sign(['presence',id,data.session,account?.id || guestCredential].join(':'));
    await storage.run('DELETE FROM presence_owners WHERE NOT EXISTS (SELECT 1 FROM workspace_presence WHERE workspace_presence.workspace=presence_owners.workspace AND workspace_presence.session_id=presence_owners.session_id AND workspace_presence.last_seen>=?)',now-120000);
    await storage.run('DELETE FROM workspace_presence WHERE last_seen<?',now-120000);
    await storage.run(`INSERT INTO workspace_presence(workspace,session_id,display_name,picture,device,last_seen) VALUES(?,?,?,?,?,?)
      ON CONFLICT(workspace,session_id) DO UPDATE SET display_name=excluded.display_name,picture=excluded.picture,device=excluded.device,last_seen=excluded.last_seen`,
      id,presenceId,displayName,account?.picture || null,data.device.trim() || 'Device',now);
    await storage.run('INSERT INTO presence_owners VALUES(?,?,?,?) ON CONFLICT(workspace,session_id) DO UPDATE SET kind=excluded.kind,principal=excluded.principal',id,presenceId,membership?'account':'guest',membership?account.id:guest.credential);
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
