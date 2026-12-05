import { readFile, rename, writeFile } from 'node:fs/promises';
import { migrateState, seed, validState, viewOf } from './public/model.js';
import { body, json } from './http.js';

const historyLimit = 24;
const historyKinds = new Set(['autosave', 'pinned', 'settings', 'reconnected', 'resolved', 'reset']);

export class ConcurrentWorkspaceWrite extends Error {}

export async function loadWorkspace(database, initialState = seed, shared) {
  let version;
  let checkpoint = { revision: 0, state: initialState, savedAt: null, device: null, events: [], receipts: [], history: [], views: [] };
  try {
    let stored;
    if (shared) {
      await shared.run('INSERT INTO workspace_data VALUES(?,0,?) ON CONFLICT(id) DO NOTHING',database,JSON.stringify(checkpoint));
      const row = await shared.get('SELECT version,document FROM workspace_data WHERE id=?',database);
      version = Number(row.version);
      stored = JSON.parse(row.document);
    } else {
      stored = JSON.parse(await readFile(database,'utf8'));
    }
    checkpoint = { ...checkpoint, ...stored, state: migrateState(stored.state) };
    if (!stored.views && stored.deviceId) {
      checkpoint.views = [{ id: stored.deviceId, name: stored.device, savedAt: stored.savedAt, view: viewOf(checkpoint.state) }];
    }
    if (stored.receipt && !stored.receipts) checkpoint.receipts = [stored.receipt];
    if (!validState(checkpoint.state) || !Number.isSafeInteger(checkpoint.revision)) throw new Error('Invalid checkpoint');
    checkpoint.history = checkpoint.history.map(entry => ({ ...entry, state: migrateState(entry.state) }))
      .filter(entry => validState(entry.state));
    if (checkpoint.revision && !checkpoint.history.length) checkpoint.history = [snapshot(checkpoint, 'saved')];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let writeQueue = Promise.resolve();
  function withWriteLock(action) {
    const result = writeQueue.then(action);
    writeQueue = result.catch(() => {});
    return result;
  }

  function publicCheckpoint(acknowledged = false) {
    const { revision, state, savedAt, device, deviceId, events, views } = checkpoint;
    return { revision, state, savedAt, device, deviceId, events, views, acknowledged };
  }

  const eventTypes = new Set(['resumed', 'offline', 'resolved']);
  const validId = id => typeof id === 'string' && /^[a-z0-9-]{12,100}$/i.test(id);
  const validDevice = device => typeof device === 'string' && device.trim() && device.length <= 40;

  async function commit(next) {
    if (shared) {
      const result = await shared.run('UPDATE workspace_data SET document=?,version=version+1 WHERE id=? AND version=?',JSON.stringify(next),database,version);
      if (!result.changes) throw new ConcurrentWorkspaceWrite();
      version++;
    } else {
      const temporary = database + '.tmp';
      await writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
      await rename(temporary, database);
    }
    checkpoint = next;
  }

  function appendEvent(events, event) {
    return [{ at: new Date().toISOString(), ...event }, ...events].slice(0, 30);
  }

  function snapshot({ revision, state, savedAt, device, deviceId }, kind, source) {
    return { revision, state, savedAt, device, deviceId, kind, ...(source !== undefined && { source }) };
  }

  function recordCheckpoint(data, kind, source) {
    const next = {
      revision: checkpoint.revision + 1,
      state: data.state,
      savedAt: new Date().toISOString(),
      device: data.device,
      deviceId: data.deviceId,
      receipts: [data.id, ...checkpoint.receipts].slice(0, 100),
      events: appendEvent(checkpoint.events, {
        id: data.id, type: kind === 'restored' ? 'restored' : 'synced', device: data.device,
        revision: checkpoint.revision + 1, ...(source !== undefined && { source })
      })
    };
    const [latest] = checkpoint.history;
    next.views = data.deviceId ? [
      { id: data.deviceId, name: data.device, savedAt: next.savedAt, view: viewOf(data.state) },
      ...checkpoint.views.filter(entry => entry.id !== data.deviceId)
    ].slice(0, 16) : checkpoint.views;
    const groupAutosaves = kind === 'autosave' && latest?.kind === 'autosave' && data.deviceId && latest.deviceId === data.deviceId &&
      Date.parse(next.savedAt) - Date.parse(latest.savedAt) < 60_000 &&
      Date.parse(next.savedAt) - Date.parse(latest.groupStarted ?? latest.savedAt) < 60_000;
    const entry = snapshot(next, kind, source);
    if (groupAutosaves) entry.groupStarted = latest.groupStarted ?? latest.savedAt;
    next.history = [entry, ...checkpoint.history.slice(groupAutosaves ? 1 : 0)].slice(0, historyLimit);
    return next;
  }

  function historyResponse(res, status = 200) {
    const checkpoints = checkpoint.history.map(({ revision, state, savedAt, device, kind, source }) =>
      snapshot({ revision, state, savedAt, device }, kind, source));
    return json(res, status, { revision: checkpoint.revision, checkpoints });
  }

  async function handle(req, res, path, payload) {
    if (path === '/api/history') {
      if (req.method !== 'GET') return json(res, 405, { message: 'Method not allowed.' });
      return historyResponse(res);
    }
    if (path === '/api/history/restore') {
      if (req.method !== 'POST') return json(res, 405, { message: 'Method not allowed.' });
      const data = payload === undefined ? await body(req) : payload;
      if (!validId(data?.id) || !validDevice(data.device) || (data.deviceId !== undefined && !validId(data.deviceId)) ||
          !Number.isSafeInteger(data.base) || data.base < 0 ||
          !Number.isSafeInteger(data.source) || data.source <= 0) {
        return json(res, 400, { message: 'Invalid restore request.' });
      }
      return withWriteLock(async () => {
        if (checkpoint.receipts.includes(data.id)) return json(res, 200, publicCheckpoint(true));
        if (data.base !== checkpoint.revision) return historyResponse(res, 409);
        const selected = checkpoint.history.find(entry => entry.revision === data.source);
        if (!selected) return historyResponse(res, 404);
        await commit(recordCheckpoint({ ...data, state: selected.state }, 'restored', selected.revision));
        return json(res, 200, publicCheckpoint(true));
      });
    }
    if (path === '/api/activity') {
      if (req.method !== 'POST') return json(res, 405, { message: 'Method not allowed.' });
      const data = payload === undefined ? await body(req) : payload;
      if (!validId(data?.id) || !validDevice(data.device) || !eventTypes.has(data.type) ||
          !Number.isSafeInteger(data.revision) || data.revision < 0) return json(res, 400, { message: 'Invalid activity.' });
      return withWriteLock(async () => {
        if (!checkpoint.events.some(event => event.id === data.id)) {
          const time = typeof data.at === 'string' ? Date.parse(data.at) : NaN;
          const at = Number.isFinite(time) ? new Date(Math.min(time, Date.now())).toISOString() : new Date().toISOString();
          const event = { id: data.id, device: data.device, type: data.type, at, revision: Math.min(data.revision, checkpoint.revision) };
          await commit({ ...checkpoint, events: appendEvent(checkpoint.events, event) });
        }
        return json(res, 200, { events: checkpoint.events });
      });
    }
    if (req.method === 'GET') return json(res, 200, publicCheckpoint());
    if (req.method !== 'PUT') return json(res, 405, { message: 'Method not allowed.' });
    const data = payload === undefined ? await body(req) : payload;
    if (!Number.isSafeInteger(data?.base) || data.base < 0 || !validState(data.state) ||
        !validId(data.id) || !validDevice(data.device) || (data.deviceId !== undefined && !validId(data.deviceId)) ||
        (data.kind !== undefined && !historyKinds.has(data.kind))) {
      return json(res, 400, { message: 'Invalid checkpoint.' });
    }
    return withWriteLock(async () => {
      if (checkpoint.receipts.includes(data.id)) return json(res, 200, publicCheckpoint(true));
      if (data.base !== checkpoint.revision) return json(res, 409, publicCheckpoint());
      await commit(recordCheckpoint(data, data.kind ?? 'autosave'));
      return json(res, 200, publicCheckpoint(true));
    });
  }
  return { handle, current: publicCheckpoint, initialize: () => commit(checkpoint) };
}
