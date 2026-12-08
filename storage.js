import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import pg from 'pg';

const schema = `
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, identity TEXT UNIQUE, email TEXT, salt TEXT, password TEXT, recovery TEXT);
    CREATE TABLE IF NOT EXISTS user_profiles(id TEXT PRIMARY KEY, picture TEXT);
    CREATE TABLE IF NOT EXISTS user_display_names(id TEXT PRIMARY KEY, display_name TEXT);
    CREATE TABLE IF NOT EXISTS workspace_access_settings(workspace TEXT PRIMARY KEY, max_users INTEGER);
    CREATE TABLE IF NOT EXISTS guest_members(workspace TEXT, credential TEXT, role TEXT, label TEXT, revoked INTEGER DEFAULT 0, PRIMARY KEY(workspace,credential));
    CREATE TABLE IF NOT EXISTS presence_owners(workspace TEXT, session_id TEXT, kind TEXT, principal TEXT, PRIMARY KEY(workspace,session_id));
    CREATE TABLE IF NOT EXISTS workspace_presence(workspace TEXT, session_id TEXT, display_name TEXT, picture TEXT, device TEXT, last_seen BIGINT, PRIMARY KEY(workspace,session_id));
    CREATE TABLE IF NOT EXISTS usernames(username TEXT PRIMARY KEY, user_id TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS registration_codes(email TEXT PRIMARY KEY, digest TEXT, expires BIGINT, attempts INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS challenges(identity TEXT, purpose TEXT, digest TEXT, expires BIGINT, PRIMARY KEY(identity,purpose));
    CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, "user" TEXT, expires BIGINT);
    CREATE TABLE IF NOT EXISTS members("user" TEXT, workspace TEXT, role TEXT, PRIMARY KEY("user",workspace));
    CREATE UNIQUE INDEX IF NOT EXISTS workspace_owner ON members(workspace) WHERE role='owner';
    CREATE TABLE IF NOT EXISTS rate_windows(name TEXT PRIMARY KEY, until_ms BIGINT, hits INTEGER);
    CREATE INDEX IF NOT EXISTS rate_windows_expiry ON rate_windows(until_ms);
    CREATE TABLE IF NOT EXISTS oauth_flows(state TEXT PRIMARY KEY, verifier TEXT, expires BIGINT, next TEXT);
    CREATE TABLE IF NOT EXISTS pairing(workspace TEXT PRIMARY KEY, digest TEXT UNIQUE, expires BIGINT);
    CREATE TABLE IF NOT EXISTS workspace_data(id TEXT PRIMARY KEY, version BIGINT, document TEXT);
`;

export async function openStorage(directory, connectionString) {
  if (!connectionString) {
    const db = new DatabaseSync(join(directory,'accounts.sqlite'));
    db.exec('PRAGMA journal_mode=WAL;'+schema);
    let queue = Promise.resolve();
    function enqueue(action) {
      const result=queue.then(action);
      queue=result.catch(()=>{});
      return result;
    }
    const direct = {
      get: (sql,...args) => db.prepare(sql).get(...args),
      all: (sql,...args) => db.prepare(sql).all(...args),
      run: (sql,...args) => db.prepare(sql).run(...args)
    };
    return {
      get: (sql,...args) => enqueue(()=>direct.get(sql,...args)),
      all: (sql,...args) => enqueue(()=>direct.all(sql,...args)),
      run: (sql,...args) => enqueue(()=>direct.run(sql,...args)),
      transaction: action => enqueue(async () => {
        db.exec('BEGIN IMMEDIATE');
        try { const value=await action(direct); db.exec('COMMIT'); return value; }
        catch (error) { db.exec('ROLLBACK'); throw error; }
      }),
      close: () => db.close()
    };
  }
  const pool = new pg.Pool({ connectionString, max: 8, connectionTimeoutMillis: 8000 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(82315910)');
    await client.query(schema);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  function query(sql,args) {
    let index=0;
    return pool.query(sql.replace(/\?/g,()=>'$'+(++index)),args);
  }
  const adapter = {
    get: async (sql,...args) => (await query(sql,args)).rows[0],
    all: async (sql,...args) => (await query(sql,args)).rows,
    run: async (sql,...args) => ({ changes:(await query(sql,args)).rowCount }),
    close: () => pool.end()
  };
  adapter.transaction = async (action, workspace) => {
    const client = await pool.connect();
    const query = (sql,args) => { let i=0; return client.query(sql.replace(/\?/g,()=>'$'+(++i)),args); };
    const tx = {
      get: async (sql,...args) => (await query(sql,args)).rows[0],
      all: async (sql,...args) => (await query(sql,args)).rows,
      run: async (sql,...args) => ({changes:(await query(sql,args)).rowCount})
    };
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[workspace]);
      const value = await action(tx);
      await client.query('COMMIT');
      return value;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  };
  return adapter;
}


export async function allowRequest(storage,name,limit,windowMs) {
  const now = Date.now();
  if (Math.random() < 1 / 128) await storage.run('DELETE FROM rate_windows WHERE until_ms<?',now-86400000);
  const counter = await storage.get(
    `INSERT INTO rate_windows VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET
      hits=CASE WHEN rate_windows.until_ms<=? THEN 1 ELSE rate_windows.hits+1 END,
      until_ms=CASE WHEN rate_windows.until_ms<=? THEN excluded.until_ms ELSE rate_windows.until_ms END
     RETURNING hits`,name,now+windowMs,now,now);
  return counter.hits<=limit;
}
