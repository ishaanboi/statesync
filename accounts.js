import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { allowRequest } from './storage.js';
import { json, body, clientAddress } from './http.js';

const derive = promisify(scrypt);
const token = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
const cookie = (req, name) => (req.headers.cookie || '').split(/;\s*/).find(part => part.startsWith(name + '='))?.slice(name.length + 1) || '';
const age = 7 * 86400;

export function accounts(storage, env = process.env, otpSecret = env.STATESYNC_SESSION_SECRET || randomBytes(32)) {
  const registrationDigest = (email, code) => createHmac('sha256',otpSecret).update('register:'+email+':'+code).digest('hex');
  const {get,run,all} = storage;
  const mail = Boolean(env.RESEND_API_KEY && env.STATESYNC_MAIL_FROM);
  const demoRecipient = (env.STATESYNC_DEMO_OTP_EMAIL || '').trim().toLowerCase();
  const publicOrigin = env.STATESYNC_PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL;
  const google = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && publicOrigin);
  const callback = google ? new URL('/auth/google/callback', publicOrigin) : null;
  if (callback && callback.protocol !== 'https:' &&
      !(callback.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(callback.hostname))) {
    throw new Error('Google sign-in requires an HTTPS public origin or HTTP localhost.');
  }
  function setCookie(req,res,name,value,seconds,policy='Strict') {
    const secure = req.socket.encrypted || env.STATESYNC_SECURE_COOKIE === '1' || callback?.protocol === 'https:';
    res.appendHeader('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=${policy}; Max-Age=${seconds}${secure ? '; Secure' : ''}`);
  }
  async function login(req,res,id) {
    const value = token();
    await run('DELETE FROM sessions WHERE expires<=? OR digest=?',Date.now(),hash(cookie(req,'ss_account')));
    await run('INSERT INTO sessions VALUES(?,?,?)',hash(value),id,Date.now()+age*1000);
    setCookie(req,res,'ss_account',value,age);
  }
  function user(req) {
    return get('SELECT users.id,users.email,user_profiles.picture,user_display_names.display_name FROM sessions JOIN users ON users.id=sessions."user" LEFT JOIN user_profiles ON users.id=user_profiles.id LEFT JOIN user_display_names ON users.id=user_display_names.id WHERE digest=? AND expires>?',hash(cookie(req,'ss_account')),Date.now());
  }
  const role = async (id,ws) => id && (await get('SELECT role FROM members WHERE "user"=? AND workspace=?',id,ws))?.role;
  const owned = async ws => Boolean(await get("SELECT 1 FROM members WHERE workspace=? AND role='owner'",ws));
  async function add(id,ws,level) {
    await run(`INSERT INTO members VALUES(?,?,?) ON CONFLICT("user",workspace) DO UPDATE SET role=CASE WHEN excluded.role='owner' THEN 'owner' ELSE members.role END`,id,ws,level);
  }
  function redirect(res,target) {
    res.writeHead(303,{Location:target,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}); res.end();
  }
  async function handle(req,res,url,account,room) {
    const path=url.pathname;
    if (path==='/auth/google' && req.method==='GET') {
      if (!google) return redirect(res,'/?workspaces&authError=setup');
      await run('DELETE FROM oauth_flows WHERE expires<=?',Date.now());
      if ((await get('SELECT COUNT(*) AS count FROM oauth_flows')).count>=1000) return redirect(res,'/?workspaces&authError=retry');
      const state=token(), verifier=token();
      const ws=url.searchParams.get('workspace');
      await run('INSERT INTO oauth_flows VALUES(?,?,?,?)',state,verifier,Date.now()+600000,/^[a-f0-9]{32}$/.test(ws || '')?'/?workspace='+ws:'/?workspaces');
      setCookie(req,res,'ss_flow',state,600,'Lax');
      const params=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:callback,response_type:'code',scope:'openid email profile',state,
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),prompt:'select_account'});
      return redirect(res,'https://accounts.google.com/o/oauth2/v2/auth?'+params);
    }
    if (path==='/auth/google/callback' && req.method==='GET') {
      const state=url.searchParams.get('state');
      const flow=state && state===cookie(req,'ss_flow') && await get('DELETE FROM oauth_flows WHERE state=? AND expires>? RETURNING *',state,Date.now());
      if (!flow) return redirect(res,'/?workspaces&authError=retry');
      setCookie(req,res,'ss_flow','',0,'Lax');
      if (url.searchParams.has('error') || !url.searchParams.get('code')) return redirect(res,flow.next+'&authError=retry');
      try {
        const result=await fetch('https://oauth2.googleapis.com/token',{method:'POST',signal:AbortSignal.timeout(10000),body:new URLSearchParams({
          client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:callback,grant_type:'authorization_code',
          code:url.searchParams.get('code') || '',code_verifier:flow.verifier})});
        if (!result.ok) throw Error();
        const credentials=await result.json();
        const info=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+credentials.access_token}});
        if (!info.ok) throw Error();
        const profile=await info.json();
        if (!profile.sub || !profile.email || profile.email_verified!==true) throw Error();
        const identity='google:'+profile.sub;
        await run('INSERT INTO users(id,identity,email) VALUES(?,?,?) ON CONFLICT(identity) DO UPDATE SET email=excluded.email',token(),identity,profile.email);
        const googleUser = await get('SELECT id FROM users WHERE identity=?',identity);
        let picture = null;
        try {
          const url = new URL(profile.picture);
          if (url.protocol === 'https:' && (url.hostname === 'googleusercontent.com' || url.hostname.endsWith('.googleusercontent.com'))) picture = url.href;
        } catch { /* Accounts without a picture use an initial. */ }
        await run('INSERT INTO user_profiles(id,picture) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET picture=excluded.picture',googleUser.id,picture);
        const displayName = typeof profile.name === 'string' ? profile.name.trim().slice(0,80) : '';
        await run('INSERT INTO user_display_names(id,display_name) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name',googleUser.id,displayName);
        await login(req,res,googleUser.id);
        return redirect(res,flow.next);
      } catch { return redirect(res,flow.next+'&authError=retry'); }
    }
    if (path==='/api/account' && req.method==='GET') return json(res,200,{user:account || null,google,mail,mailDemo:Boolean(demoRecipient)});
    if (path==='/api/account/workspaces' && req.method==='GET') {
      if (!account) return json(res,401,{message:'Sign in to see your workspaces.'});
      const entries=await Promise.all((await all('SELECT workspace,role FROM members WHERE "user"=?',account.id)).map(async item=>{
        const {state,savedAt,device}=(await room(item.workspace)).current();
        return {...item,title:state.title,step:state.step,savedAt,device};
      }));
      return json(res,200,{entries:entries.sort((a,b)=>(b.savedAt || '').localeCompare(a.savedAt || ''))});
    }
    if (req.method!=='POST') return json(res,404,{message:'Page not found.'});
    const data=await body(req);
    if (!data) return json(res,400,{message:'Expected account details.'});
    if (path==='/api/account/logout') {
      await run('DELETE FROM sessions WHERE digest=?',hash(cookie(req,'ss_account')));
      setCookie(req,res,'ss_account','',0);
      return json(res,200,{ok:true});
    }
    if (!['/api/account/register','/api/account/login','/api/account/reset','/api/account/code'].includes(path)) return json(res,404,{message:'Page not found.'});
    const email=String(data.email || '').trim().toLowerCase(), password=data.password;
    const clientKey = hash(clientAddress(req));
    const accountLimitKey = 'auth-account:' + clientKey + ':' + hash(email.slice(0,254));
    if (!await allowRequest(storage,'auth-client:'+clientKey,90,60000) || !await allowRequest(storage,accountLimitKey,20,60000)) return json(res,429,{message:'Too many attempts. Try again in a minute.'});
    if (path.endsWith('/code')) {
      if (!mail) return json(res,503,{message:'Email verification is temporarily unavailable. Try Google or continue as a guest.'});
      if (demoRecipient && email !== demoRecipient) return json(res,403,{message:'Demo email verification is available only for the Resend account owner. Use Google or continue as a guest.'});
      if (!['register','reset'].includes(data.purpose) || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res,400,{message:'Enter a valid email address.'});
      if (data.purpose==='register') {
        const code=String(randomInt(0,1000000)).padStart(6,'0');
        const codeHash=registrationDigest(email,code);
        const previous=await get('SELECT expires FROM registration_codes WHERE email=?',email);
        if (previous && Number(previous.expires)>Date.now()+540000) return json(res,429,{message:'Wait a minute before requesting another code.'});
        await run('INSERT INTO registration_codes VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,expires=excluded.expires,attempts=0',email,codeHash,Date.now()+600000);
        try {
          const sent=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),
            headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
            body:JSON.stringify({from:env.STATESYNC_MAIL_FROM,to:[email],subject:'Your StateSync verification code',text:'Your StateSync verification code is '+code+'. It expires in 10 minutes.'})});
          if (!sent.ok) throw Error();
        } catch {
          await run('DELETE FROM registration_codes WHERE email=? AND digest=?',email,codeHash);
          return json(res,503,{message:'Email delivery failed. Try again shortly.'});
        }
        return json(res,200,{ok:true});
      }
      const purpose=data.purpose, code=randomBytes(12).toString('hex');
      const previous=await get('SELECT expires FROM challenges WHERE identity=? AND purpose=?',email,purpose);
      if (previous && previous.expires>Date.now()+540000) return json(res,429,{message:'Wait a minute before requesting another code.'});
      await run('INSERT INTO challenges VALUES(?,?,?,?) ON CONFLICT(identity,purpose) DO UPDATE SET digest=excluded.digest,expires=excluded.expires',email,purpose,hash(code),Date.now()+600000);
      try {
        const sent=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),
          headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({from:env.STATESYNC_MAIL_FROM,to:[email],subject:'Your StateSync '+(purpose==='reset'?'password reset':'verification')+' code',text:'Your code is '+code+'. It expires in 10 minutes.'})});
        if (!sent.ok) throw Error();
      } catch {
        await run('DELETE FROM challenges WHERE identity=? AND purpose=? AND digest=?',email,purpose,hash(code));
        return json(res,503,{message:'Email delivery failed. Try again shortly.'});
      }
      return json(res,200,{ok:true});
    }
    const validEmail=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length<=254;
    if (typeof password!=='string' || password.length<10 || password.length>256)
      return json(res,400,{message:'Enter a password between 10 and 256 characters.'});
    const username=typeof data.username==='string' ? data.username.trim().toLowerCase() : '';
    let record;
    if (path.endsWith('/login') && !email.includes('@')) {
      record=await get('SELECT users.* FROM usernames JOIN users ON users.id=usernames.user_id WHERE usernames.username=?',email);
    } else {
      if (!validEmail) return json(res,400,{message:'Enter a valid email address.'});
      record=await get('SELECT * FROM users WHERE identity=?','email:'+email);
    }
    let id=record?.id, recoveryCode;
    if (path.endsWith('/login')) {
      const candidate=await derive(password,record?.salt || 'statesync-unknown',64);
      if (!record || !timingSafeEqual(candidate,Buffer.from(record.password,'hex'))) return json(res,401,{message:'Check your username or email and password.'});
    } else if (path.endsWith('/register')) {
      if (!mail) return json(res,503,{message:'Email verification is temporarily unavailable. Try Google or continue as a guest.'});
      if (!/^[a-z0-9_]{3,24}$/.test(username)) return json(res,400,{message:'Username must be 3–24 letters, numbers or underscores.'});
      const code=String(data.recoveryCode || '').trim();
      if (!/^\d{6}$/.test(code)) return json(res,400,{message:'Enter the six-digit verification code.'});
      const attempt=await run('UPDATE registration_codes SET attempts=attempts+1 WHERE email=? AND expires>? AND attempts<5',email,Date.now());
      if (!attempt.changes) return json(res,403,{message:'Code expired or too many attempts. Request a new code.'});
      const proof=registrationDigest(email,code);
      const match=await get('SELECT digest FROM registration_codes WHERE email=? AND digest=? AND expires>?',email,proof,Date.now());
      if (!match) return json(res,403,{message:'That verification code is incorrect.'});
      const salt=token(), key=(await derive(password,salt,64)).toString('hex');
      id=token(); recoveryCode=token();
      try {
        const created=await storage.transaction(async db=>{
          if (await db.get('SELECT 1 AS found FROM usernames WHERE username=?',username)) return 'username';
          if (await db.get('SELECT 1 AS found FROM users WHERE identity=?','email:'+email)) return 'email';
          const used=await db.run('DELETE FROM registration_codes WHERE email=? AND digest=? AND expires>? AND attempts<=5',email,proof,Date.now());
          if (!used.changes) return 'code';
          await db.run('INSERT INTO users VALUES(?,?,?,?,?,?)',id,'email:'+email,email,salt,key,hash(recoveryCode));
          await db.run('INSERT INTO usernames VALUES(?,?)',username,id);
          await db.run('INSERT INTO user_display_names VALUES(?,?)',id,username);
          return 'created';
        },'register:'+username);
        if (created==='username') return json(res,409,{message:'That username is already taken.'});
        if (created==='email') return json(res,409,{message:'That email is registered. Sign in or reset your password.'});
        if (created!=='created') return json(res,403,{message:'Request a new verification code.'});
      } catch (error) {
        if (error.code==='23505' || error.code==='SQLITE_CONSTRAINT' || (error.code==='ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(error.message))) return json(res,409,{message:'That username or email is already registered.'});
        throw error;
      }
    } else {
      const proof=hash(String(data.recoveryCode || '').trim());
      const challenge=await get('SELECT digest FROM challenges WHERE identity=? AND purpose=? AND expires>?',email,'reset',Date.now());
      const byEmail=Boolean(challenge && challenge.digest===proof);
      if (!record || (!byEmail && record.recovery!==proof)) return json(res,403,{message:'Check your email and recovery code.'});
      const salt=token(), key=(await derive(password,salt,64)).toString('hex');
      if (byEmail && !(await run('DELETE FROM challenges WHERE identity=? AND purpose=? AND digest=? AND expires>?',email,'reset',proof,Date.now())).changes) return json(res,403,{message:'Request a new email code.'});
      recoveryCode=token();
      if (!(await run('UPDATE users SET password=?,salt=?,recovery=? WHERE id=? AND recovery=?',key,salt,hash(recoveryCode),id,byEmail?record.recovery:proof)).changes)
        return json(res,409,{message:'This recovery code was already used.'});
      await run('DELETE FROM sessions WHERE "user"=?',id);
    }
    await login(req,res,id);
    return json(res,200,{user:{id,email:record?.email || email,display_name:username || undefined},recoveryCode});
  }
  return {handle,user,role,owned,add};
}
