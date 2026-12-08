import { demoSeed, draftKey, draftRangeKey, equal, merge, migrateState, rangeKey, ranges, seed, steps, validState, viewOf, widgetData, widgets } from '/model.js';
import qrcode from '/vendor/qrcode.js';
import { decodeCarry, encodeCarry } from '/model.js';
import { countDrafts, createHistoryUI } from '/history.js';

// An open demo can serve the updated shell before its Node process restarts.
const { identify, setupAccounts, scopeSuffix, identityHeader } = await import('/accounts.js').catch(() => ({
  identify() {}, scopeSuffix: () => '', identityHeader: () => ({}),
  setupAccounts() {
    const explain = () => {
      const dialog = document.getElementById('account-dialog');
      document.getElementById('account-form').hidden = true;
      document.getElementById('account-methods').hidden = true;
      document.getElementById('account-info').textContent = 'Accounts require the updated StateSync server. Guest workspaces are available here.';
      dialog.showModal();
    };
    document.getElementById('entry-account').onclick = explain;
    document.getElementById('editor-account').onclick = explain;
    if (new URLSearchParams(location.search).has('account')) explain();
  }
}));
await identify();
const $ = id => document.getElementById(id);
const workspaceParam = new URL(location.href).searchParams.get('workspace');
const workspace = /^[a-f0-9]{32}$/.test(workspaceParam || '') ? workspaceParam : null;
const workspaceURL = new URL('/', location.origin);
if (workspace) workspaceURL.searchParams.set('workspace', workspace);
else workspaceURL.searchParams.set('shared', '1');
const fragment = new URLSearchParams(location.hash.slice(1));
const inviteToken = workspace && fragment.get('invite');
let carryToken = fragment.get('checkpoint');
if (inviteToken || carryToken) history.replaceState(null, '', workspaceURL);
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#checkpoint=') || location.hash.startsWith('#invite=')) location.reload();
});
const apiPrefix = workspace ? '/api/w/' + workspace : '/api';
let accessRole;
let inviteGeneration = 0;
document.querySelector('.brand').href = '/?workspaces';
const recentKey = () => 'statesync-recent-v1' + scopeSuffix();
let lastSummary;

function recentWorkspaces() {
  try {
    const entries = JSON.parse(localStorage.getItem(recentKey()) || '[]');
    return Array.isArray(entries) ? entries.filter(entry => entry && /^[a-f0-9]{32}$/.test(entry.id) &&
      typeof entry.title === 'string' && steps.includes(entry.step)) : [];
  } catch { return []; }
}

function rememberWorkspace(state) {
  if (!workspace || !state || document.hidden) return;
  const drafts = countDrafts(state);
  const summary = [state.title, state.step, drafts].join('\n');
  if (lastSummary === summary) return;
  try {
    const entry = { id: workspace, title: state.title, step: state.step, drafts };
    const entries = recentWorkspaces().filter(item => item.id !== workspace);
    localStorage.setItem(recentKey(), JSON.stringify([entry, ...entries].slice(0, 8)));
    lastSummary = summary;
  } catch { /* The exact editor state is saved independently in IndexedDB. */ }
}

function showRecentWorkspaces() {
  const entries = workspace ? [] : recentWorkspaces();
  $('recent-workspaces').hidden = !entries.length;
  $('recent-list').replaceChildren(...entries.map(entry => {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = '/?workspace=' + entry.id;
    link.append(element('strong', '', entry.title || 'Untitled dashboard'),
      element('small', '', entry.step + (entry.drafts ? ' · ' + entry.drafts + (entry.drafts === 1 ? ' unfinished draft' : ' unfinished drafts') : '')));
    li.append(link);
    return li;
  }));
}
const fields = Object.keys(seed);
const labels = { title: 'Dashboard title', order: 'Widget order', adjustment: 'Revenue adjustment' };
for (const [id, widget] of Object.entries(widgets)) {
  labels[id] = `${widget.title} display name`;
  labels[draftKey(id)] = `${widget.title} unfinished name`;
  labels[rangeKey(id)] = `${widget.title} reporting period`;
  labels[draftRangeKey(id)] = `${widget.title} unfinished reporting period`;
}

const dock = document.querySelector('.workspace-dock');
const dockMotion = matchMedia('(prefers-reduced-motion: reduce)');
function resetDock() {
  dock.querySelectorAll('.dock-item').forEach(item => item.style.removeProperty('--dock-scale'));
}
dock.addEventListener('pointermove', event => {
  if (dockMotion.matches || event.pointerType !== 'mouse') return;
  dock.querySelectorAll('.dock-item').forEach(item => {
    const rect = item.getBoundingClientRect();
    const distance = Math.abs(event.clientX - (rect.left + rect.width / 2));
    item.style.setProperty('--dock-scale', String(1 + 0.65 * Math.max(0, 1 - distance / 180)));
  });
});
dock.addEventListener('pointerleave', resetDock);
dockMotion.addEventListener('change', resetDock);

const mobile = matchMedia('(max-width: 670px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
for (const card of document.querySelectorAll('.entry-card, .entry-message')) {
  function lightCardEdge(event) {
    const rect = card.getBoundingClientRect();
    const dx = event.clientX - rect.left - rect.width / 2;
    const dy = event.clientY - rect.top - rect.height / 2;
    const proximity = Math.min(1, Math.max(Math.abs(dx) / (rect.width / 2), Math.abs(dy) / (rect.height / 2)));
    card.style.setProperty('--entry-pointer-angle', (Math.atan2(dy, dx) * 180 / Math.PI + 90) + 'deg');
    card.style.setProperty('--entry-glow-strength', String(.35 + .65 * proximity));
  }
  function releaseCardEdge() {
    card.style.removeProperty('--entry-pointer-angle');
    card.style.removeProperty('--entry-glow-strength');
  }
  card.addEventListener('pointermove', lightCardEdge, { passive: true });
  card.addEventListener('pointerdown', lightCardEdge, { passive: true });
  card.addEventListener('pointerleave', releaseCardEdge);
  card.addEventListener('pointercancel', releaseCardEdge);
}
const sheet = $('inspector-section');
const sheetGrip = $('sheet-grip');
const deviceDefault = mobile.matches ? 'Phone' : 'Laptop';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
const documentId = newId();
const guestVersion = 'statesync-guest-version-' + (workspace || 'legacy');
const guestSuffix = () => localStorage.getItem(guestVersion) || '';
const tabPrefix = 'statesync-tab-' + (workspace || 'legacy');
let tabKey = tabPrefix + (scopeSuffix() || guestSuffix());
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-US');
let device = deviceDefault;
let deviceId = newId();
let events = [];
let offlineRecorded = false;
let base;
let local;
let flight;
let conflict;
let busy = false;
let offline = false;
let timer;
let notice = '';
let storageError = false;
let serverUnavailable = false;
let localReady = false;
let saved = Promise.resolve();
let sharedHistory = [];
let historyRevision = 0;
let recoveryCopies = [];
let checkpointIntent;
let restoreRequest;
let restoring = false;
let activeSync = Promise.resolve();
let undoDraft;
const previewing = () => !$('resume').hidden;
let sheetOffset = 0;
let sheetFrame = 0;
let sheetDrag;

function placeSheet(offset) {
  sheetOffset = offset;
  sheet.style.translate = offset ? `0 ${offset}px` : '';
}

function resetSheetMotion() {
  cancelAnimationFrame(sheetFrame);
  sheetFrame = 0;
  sheetDrag = null;
  placeSheet(0);
}

function settleSheet(target, velocity = 0, complete = () => {}) {
  cancelAnimationFrame(sheetFrame);
  if (reducedMotion.matches) {
    placeSheet(target);
    complete();
    return;
  }
  let previous = performance.now();
  const frequency = 19;
  function frame(now) {
    let remaining = Math.min((now - previous) / 1000, 0.032);
    let position = sheetOffset;
    previous = now;
    while (remaining > 0) {
      const dt = Math.min(remaining, 1 / 120);
      velocity += (-(frequency ** 2) * (position - target) - 2 * frequency * velocity) * dt;
      position += velocity * dt;
      remaining -= dt;
    }
    if (Math.abs(position - target) < 0.5 && Math.abs(velocity) < 8) {
      sheetFrame = 0;
      placeSheet(target);
      complete();
    } else {
      placeSheet(position);
      sheetFrame = requestAnimationFrame(frame);
    }
  }
  sheetFrame = requestAnimationFrame(frame);
}

function revealSheet() {
  if (!mobile.matches || reducedMotion.matches) return;
  placeSheet(20);
  settleSheet(0);
}

function closeSheet() {
  change({ panel: false });
  render({ focus: mobile.matches ? `select-${local.selected}` : 'panel' });
}

sheetGrip.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || !mobile.matches || !local?.panel) return;
  cancelAnimationFrame(sheetFrame);
  sheetFrame = 0;
  sheetGrip.setPointerCapture(event.pointerId);
  sheetDrag = { id: event.pointerId, y: event.clientY, offset: sheetOffset, samples: [{ y: event.clientY, at: event.timeStamp }] };
});

sheetGrip.addEventListener('pointermove', event => {
  if (sheetDrag?.id !== event.pointerId) return;
  const next = sheetDrag.offset + event.clientY - sheetDrag.y;
  placeSheet(next < 0 ? Math.max(next * 0.25, -24) : next);
  sheetDrag.samples.push({ y: event.clientY, at: event.timeStamp });
  sheetDrag.samples = sheetDrag.samples.filter(sample => event.timeStamp - sample.at <= 80);
});

function finishSheetDrag(event) {
  if (sheetDrag?.id !== event.pointerId) return;
  const start = sheetDrag.samples[0];
  sheetDrag = null;
  if (event.type !== 'pointerup') { settleSheet(0); return; }
  const elapsed = event.timeStamp - start.at;
  const velocity = elapsed > 0 && elapsed <= 100 ? Math.max(-1800, Math.min(1800, (event.clientY - start.y) * 1000 / elapsed)) : 0;
  const height = sheet.offsetHeight;
  const dismiss = sheetOffset + velocity * 0.13 > Math.min(100, height * 0.33);
  settleSheet(dismiss ? Math.max(height + 12, sheetOffset) : 0, velocity, dismiss ? closeSheet : undefined);
}

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) sheetGrip.addEventListener(type, finishSheetDrag);
mobile.addEventListener('change', resetSheetMotion);
reducedMotion.addEventListener('change', resetSheetMotion);

const openDatabase = suffix => new Promise((resolve, reject) => {
  const request = indexedDB.open('statesync-v1' + (workspace ? '-' + workspace : '') + suffix, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('workspace');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

let database = openDatabase(scopeSuffix() || guestSuffix());

async function adoptGuestCache() {
  await saved;
  const oldSuffix = guestSuffix();
  const oldKey = tabPrefix + oldSuffix;
  const old = await openDatabase(oldSuffix);
  const target = await openDatabase(scopeSuffix());
  try {
    const snapshot = await new Promise((resolve,reject) => {
      const read = old.transaction('workspace').objectStore('workspace').get('checkpoint');
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    if (snapshot) await new Promise((resolve,reject) => {
      const tx = target.transaction('workspace','readwrite');
      const store = tx.objectStore('workspace');
      const read = store.get('checkpoint');
      read.onsuccess = () => { if (!read.result) store.put(snapshot,'checkpoint'); };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    tabKey = tabPrefix + scopeSuffix();
    const tab = sessionStorage.getItem(oldKey);
    if (tab && !sessionStorage.getItem(tabKey)) sessionStorage.setItem(tabKey,tab);
    sessionStorage.removeItem(oldKey);
    localStorage.setItem(guestVersion,'-guest-'+newId());
    const guestRecent = 'statesync-recent-v1';
    const recent = JSON.parse(localStorage.getItem(guestRecent) || '[]');
    localStorage.setItem(guestRecent,JSON.stringify(recent.filter(item=>item.id!==workspace)));
    (await database).close();
    database = Promise.resolve(target);
  } finally { old.close(); }
}

async function readCache() {
  const db = await database;
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspace').objectStore('workspace').get('checkpoint');
    request.onsuccess = () => {
      let tab;
      try { tab = JSON.parse(sessionStorage.getItem(tabKey)); } catch { /* Use the durable device checkpoint. */ }
      resolve(tab && validState(tab.local) && validState(tab.base?.state)
        ? { ...tab, sharedHistory: request.result?.sharedHistory ?? [], historyRevision: request.result?.historyRevision ?? 0,
          recoveryCopies: request.result?.recoveryCopies ?? [] }
        : request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

function persist() {
  const snapshot = { documentId, base, local, flight, conflict, device, deviceId, events, offline, offlineRecorded,
    sharedHistory, historyRevision, recoveryCopies, checkpointIntent, restoreRequest };
  try {
    // Each tab owns its draft on reload. IndexedDB also survives closing the tab.
    sessionStorage.setItem(tabKey, JSON.stringify({ base, local, flight, conflict, device, deviceId, events,
      offline, offlineRecorded, checkpointIntent, restoreRequest }));
  } catch { /* IndexedDB remains the durable recovery path. */ }
  localReady = false;
  const write = saved.then(async () => {
    const db = await database;
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('workspace', 'readwrite');
      const store = transaction.objectStore('workspace');
      const read = store.get('checkpoint');
      read.onsuccess = () => {
        const prior = read.result;
        const priorPending = prior?.base && !equal(prior.local, prior.base.state);
        const displaced = priorPending && prior.documentId !== documentId && !equal(prior.local, snapshot.local);
        const copies = [
          ...(displaced ? [{ id: newId(), savedAt: new Date().toISOString(), device: prior.device, state: prior.local }] : []),
          ...snapshot.recoveryCopies, ...(prior?.recoveryCopies || [])
        ];
        snapshot.recoveryCopies = copies.filter((copy, index) =>
          copies.findIndex(item => equal(item.state, copy.state)) === index).slice(0, 5);
        recoveryCopies = snapshot.recoveryCopies;
        store.put(snapshot, 'checkpoint');
      };
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    storageError = false;
    return true;
  }).catch(() => { storageError = true; return false; });
  saved = write;
  write.then(() => {
    if (saved === write) {
      localReady = !storageError;
      if (localReady) rememberWorkspace(snapshot.local);
    }
    status();
  });
  return write;
}

function status() {
  const pending = base && local ? fields.filter(key => !equal(base.state[key], local[key])).length : 0;
  let mode = 'idle';
  let message = 'Opening workspace…';
  if (!$('signin').hidden) message = 'Workspace locked';
  else if (storageError) [mode, message] = ['error', 'Local storage unavailable'];
  else if (conflict) [mode, message] = ['conflict', 'Conflict needs review'];
  else if (offline || !navigator.onLine) [mode, message] = ['offline', pending
    ? (localReady ? 'Offline · Saved on this device' : 'Offline · Saving on this device…')
    : checkpointIntent ? 'Offline · Checkpoint queued' : 'Offline'];
  else if (serverUnavailable) [mode, message] = ['offline', pending && localReady ? 'Saved on this device · Waiting for server' : 'Server unavailable'];
  else if (busy && (pending || flight || checkpointIntent)) [mode, message] = ['idle', 'Syncing…'];
  else if (pending || flight || checkpointIntent) [mode, message] = ['idle', localReady ? 'Saved on this device · Waiting to sync' : 'Saving on this device…'];
  else if (base) [mode, message] = ['synced', base.revision ? 'Available on other devices' : 'Ready to edit'];
  const badge = $('status');
  badge.dataset.mode = mode;
  if (badge.textContent !== message) badge.textContent = message;
  $('revision').textContent = base ? `r${base.revision}` : '—';
  $('pending').textContent = pending;
  $('timestamp').textContent = base?.savedAt ? new Date(base.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  if ($('notice').textContent !== notice) $('notice').textContent = notice;
  $('network').textContent = offline ? 'Go back online' : 'Simulate offline';
  $('network').setAttribute('aria-pressed', String(offline));
  $('retry').textContent = conflict ? 'Review conflict' : 'Sync now';
  for (const id of ['steps', 'canvas-controls', 'cards', 'inspector-section']) {
    $(id).inert = Boolean(conflict) || previewing();
  }
  $('demo-menu').inert = previewing();
}

function logActivity(type) {
  events = [{ id: newId(), type, device, revision: base.revision, at: new Date().toISOString() }, ...events].slice(0, 30);
  persist();
}

function change(values, kind) {
  if (!Object.hasOwn(values, 'textSelection') && ['selected', 'panel', 'step'].some(key =>
      Object.hasOwn(values, key) && values[key] !== local[key])) values = { ...values, textSelection: null };
  if (!kind && Object.entries(values).every(([key, value]) => equal(local[key], value))) return;
  local = { ...local, ...values };
  if (kind) checkpointIntent = { kind, id: newId() };
  if ((offline || !navigator.onLine || serverUnavailable) && !offlineRecorded) {
    offlineRecorded = true;
    checkpointIntent ??= { kind: 'reconnected', id: newId() };
    logActivity('offline');
  }
  persist();
  clearTimeout(timer);
  timer = setTimeout(sync, 450);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, action, className) {
  const node = element('button', className, text);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function draftCount() {
  return countDrafts(local);
}

function reorder(id, target, focus) {
  const order = [...local.order];
  const current = order.indexOf(id);
  if (current < 0 || target < 0 || target >= order.length || current === target) return;
  order.splice(current, 1);
  order.splice(target, 0, id);
  change({ order });
  render({ focus });
}

function render({ restoreScroll = false, focus } = {}) {
  const activeId = document.activeElement?.id;
  if ($('title').value !== local.title) $('title').value = local.title;
  $('steps').replaceChildren(...steps.map((step, index) => {
    const node = button(`${index + 1}. ${step}`, () => { change({ step }); render({ focus: `step-${step}` }); });
    node.id = `step-${step}`;
    if (step === local.step) node.setAttribute('aria-current', 'step');
    return node;
  }));
  $('cards').replaceChildren(...local.order.map((id, index) => {
    const widget = widgets[id];
    const data = widgetData(local, id);
    const card = element('article', 'card');
    card.dataset.selected = String(local.selected === id);
    const select = button(local[id] || widget.title, () => {
      const wasOpen = local.panel;
      change({ selected: id, panel: true });
      render({ focus: mobile.matches ? 'widget-label' : `select-${id}` });
      if (!wasOpen) revealSheet();
    }, 'card-select');
    select.id = `select-${id}`;
    select.setAttribute('aria-pressed', card.dataset.selected);
    const chart = element('div', 'chart');
    chart.setAttribute('aria-hidden', 'true');
    for (const height of data.bars) {
      const bar = element('span');
      bar.style.height = `${height}%`;
      chart.append(bar);
    }
    const value = id === 'revenue' ? currency.format(data.value) : id === 'conversion' ? `${data.value}%` : number.format(data.value);
    card.append(select, element('span', 'card-range', local[rangeKey(id)]), element('strong', 'value', value), element('span', 'gain', data.change), chart);
    if (local.step === 'Layout') {
      const toolbar = element('div', 'move');
      const grip = element('span', 'grip', '⠿');
      grip.draggable = true;
      grip.title = 'Drag to move widget';
      grip.setAttribute('aria-hidden', 'true');
      grip.ondragstart = event => {
        event.dataTransfer.setData('application/x-statesync-widget', id);
        event.dataTransfer.effectAllowed = 'move';
      };
      card.ondragover = event => {
        if (event.dataTransfer.types.includes('application/x-statesync-widget')) {
          event.preventDefault();
          card.classList.add('drop-target');
        }
      };
      card.ondragleave = event => { if (!card.contains(event.relatedTarget)) card.classList.remove('drop-target'); };
      card.ondrop = event => {
        event.preventDefault();
        card.classList.remove('drop-target');
        reorder(event.dataTransfer.getData('application/x-statesync-widget'), index);
      };
      toolbar.append(grip);
      for (const [delta, arrow, direction] of [[-1, '←', 'earlier'], [1, '→', 'later']]) {
        const target = index + delta;
        const move = button(arrow, () => reorder(id, target, `select-${id}`));
        move.disabled = target < 0 || target >= local.order.length;
        move.setAttribute('aria-label', `Move ${local[id] || widget.title} ${direction}`);
        toolbar.append(move);
      }
      card.append(toolbar);
    }
    return card;
  }));
  const selectedData = widgetData(local, local.selected);
  const trend = selectedData.bars;
  const canvas = $('trend-chart');
  const drawing = canvas.getContext('2d');
  canvas.width = 900;
  canvas.height = 300;
  drawing.clearRect(0, 0, canvas.width, canvas.height);
  drawing.strokeStyle = '#263443';
  drawing.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const y = 24 + i * 80;
    drawing.beginPath();
    drawing.moveTo(0, y);
    drawing.lineTo(900, y);
    drawing.stroke();
  }
  const points = trend.map((value, index) => ({
    x: 18 + index * 864 / Math.max(1, trend.length - 1),
    y: 270 - value * 2.35
  }));
  drawing.beginPath();
  points.forEach((point, index) => index ? drawing.lineTo(point.x, point.y) : drawing.moveTo(point.x, point.y));
  drawing.strokeStyle = '#8cd9f1';
  drawing.lineWidth = 4;
  drawing.lineJoin = 'round';
  drawing.stroke();
  for (const point of points) {
    drawing.beginPath();
    drawing.arc(point.x, point.y, 5, 0, Math.PI * 2);
    drawing.fillStyle = '#a4e6f5';
    drawing.fill();
  }
  const selectedTitle = local[local.selected] || widgets[local.selected].title;
  $('trend-heading').textContent = selectedTitle + ' trend';
  $('trend-period').textContent = local[rangeKey(local.selected)];
  canvas.setAttribute('aria-label', selectedTitle + ' sample trend for ' + local[rangeKey(local.selected)] + '. Values: ' + trend.join(', '));
  const groups = [0, 0, 0];
  trend.forEach((value, index) => { groups[Math.min(2, Math.floor(index * 3 / trend.length))] += value; });
  const total = groups.reduce((sum, value) => sum + value, 0);
  const first = groups[0] / total * 100;
  const second = (groups[0] + groups[1]) / total * 100;
  $('breakdown-chart').style.background = `conic-gradient(#9ce3f1 0 ${first}%, #4389bc ${first}% ${second}%, #7773c9 ${second}% 100%)`;
  $('breakdown-chart').setAttribute('aria-label', 'Sample trend distribution: ' + groups.map((value, index) => ['Early', 'Middle', 'Late'][index] + ' ' + Math.round(value / total * 100) + '%').join(', '));
  $('breakdown-legend').replaceChildren(...groups.map((value, index) => {
    const item = element('li');
    const label = element('span', 'legend-label', ['Early', 'Middle', 'Late'][index]);
    const dot = element('i', 'legend-dot');
    dot.style.background = ['#9ce3f1', '#4389bc', '#7773c9'][index];
    label.prepend(dot);
    item.append(label, element('strong', '', Math.round(value / total * 100) + '%'));
    return item;
  }));
  const detail = $('step-detail');
  if (local.step === 'Data') {
    const row = element('div', 'calculation');
    const control = element('div');
    const label = element('label', '', 'Revenue adjustment');
    label.htmlFor = 'adjustment';
    const input = element('input');
    input.id = 'adjustment';
    input.inputMode = 'decimal';
    input.value = local.adjustment;
    const output = element('output');
    const calculate = () => { output.value = `Adjusted revenue ${currency.format(widgetData(local, 'revenue').value + (Number(local.adjustment) || 0))}`; };
    input.oninput = () => {
      if (/^-?\d{0,6}(\.\d{0,2})?$/.test(input.value)) change({ adjustment: input.value });
      else input.value = local.adjustment;
      calculate();
    };
    calculate();
    control.append(label, input);
    row.append(control, output);
    detail.replaceChildren(row);
  } else if (local.step === 'Layout') {
    detail.textContent = 'Select a widget to edit its settings. Drag its handle or use the arrows to move it.';
  } else {
    const count = draftCount();
    const review = element('div', 'review-summary');
    review.append(element('strong', '', count ? `${count} unfinished widget ${count === 1 ? 'draft' : 'drafts'}` : 'All widget settings applied'));
    review.append(element('span', '', `Revenue adjustment: ${local.adjustment || 'None'}`));
    if (count) review.append(button('Open next draft', () => {
      const selected = local.order.find(id => local[draftKey(id)] !== null || local[draftRangeKey(id)] !== null);
      change({ selected, panel: true });
      render({ focus: 'widget-label' });
    }));
    detail.replaceChildren(review);
  }
  $('panel').textContent = local.panel ? 'Hide' : 'Show';
  $('panel').setAttribute('aria-expanded', String(local.panel));
  $('inspector').hidden = !local.panel;
  sheet.classList.toggle('sheet-open', local.panel);
  if (!local.panel) resetSheetMotion();
  const widgetLabel = local[draftKey(local.selected)] ?? local[local.selected];
  if ($('widget-label').value !== widgetLabel) $('widget-label').value = widgetLabel;
  $('widget-range').value = local[draftRangeKey(local.selected)] ?? local[rangeKey(local.selected)];
  renderDraft();
  status();
  if (focus) $(focus)?.focus();
  else if (activeId === 'adjustment') $('adjustment')?.focus({ preventScroll: true });
  if (restoreScroll) restorePosition();
}

function renderDraft() {
  const pending = local[draftKey(local.selected)] !== null || local[draftRangeKey(local.selected)] !== null;
  $('apply').disabled = !pending;
  $('discard-draft').hidden = !pending;
  $('undo-draft').hidden = pending || undoDraft?.widget !== local.selected;
  $('draft-state').textContent = pending ? 'Unfinished settings. Apply when ready.' : 'Changes to these settings stay as a draft until applied.';
}

function restorePosition() {
  if (mobile.matches) {
    $(`select-${local.selected}`)?.closest('.card').scrollIntoView({ block: 'center' });
  } else {
    window.scrollTo({ top: local.scroll, behavior: 'instant' });
  }
}

async function request(path = '/api/checkpoint', method = 'GET', data) {
  const url = path === '/api/workspaces' ? path : apiPrefix + path.slice(4);
  const response = await fetch(url, { method, cache: 'no-store', signal: AbortSignal.timeout(7000),
    headers: { ...identityHeader(), ...(data && {'Content-Type':'application/json'}) }, body: data && JSON.stringify(data) });
  const role = response.headers.get('X-StateSync-Role');
  if (role) { accessRole = role; if (!$('editor').hidden) $('access-button').hidden = !workspace || role !== 'owner'; }
  return response;
}

function unlock() {
  $('loading').hidden = true;
  $('resume').hidden = true;
  $('editor').hidden = true;
  $('editor').classList.remove('resume-preview');
  $('device-badge').hidden = true;
  $('presence-card').hidden = true;
  $('editor-account').hidden = true;
  $('handoff-button').hidden = true;
  $('activity-button').hidden = true;
  $('access-button').hidden = true;
  $('locked-backup').hidden = !local;
  $('signin').hidden = false;
  $('previous-shared').hidden = Boolean(workspace) || !local;
  showRecentWorkspaces();
  $('device').value = device;
  $('key-entry').hidden = Boolean(workspace);
  $('join-demo').hidden = !inviteToken;
  $('try-demo').hidden = Boolean(inviteToken);
  if (workspace) {
    $('entry-title').textContent = inviteToken ? 'Resume on this device' : 'Open this private workspace';
    $('entry-help').textContent = inviteToken
      ? 'Join to recover the dashboard, selected widget and unfinished edits on this device.'
      : 'Ask the device that started this demo for a new invite, or start your own workspace.';
  }
  if ($('activity').open) $('activity').close();
  if ($('handoff').open) $('handoff').close();
  status();
}

function openEditor(message) {
  notice = message;
  $('loading').hidden = true;
  $('resume').hidden = true;
  $('signin').hidden = true;
  $('editor').hidden = false;
  $('editor').classList.remove('resume-preview');
  showDevice();
  render({ restoreScroll: true });
  if (conflict) showConflict();
}

function showDevice() {
  $('presence-card').hidden = !workspace;
  updatePresence();
  $('editor-account').hidden = !workspace;
  $('device-badge').textContent = device;
  $('device-badge').hidden = false;
  $('handoff-button').hidden = false;
  $('activity-button').hidden = false;
  $('access-button').hidden = !workspace || accessRole !== 'owner';
}

function showResume() {
  $('loading').hidden = true;
  $('signin').hidden = true;
  $('editor').hidden = false;
  $('editor').classList.add('resume-preview');
  $('resume').hidden = false;
  showDevice();
  const localOnly = offline || serverUnavailable || !navigator.onLine || !equal(base.state, local);
  const latestView = base.views?.find(entry => entry.id === base.deviceId)?.view;
  const ownView = latestView && !equal(viewOf(local), latestView);
  $('resume-origin').textContent = localOnly || ownView ? 'Checkpoint on this device' : base.device ? `Last checkpoint from ${base.device}` : 'Shared workspace checkpoint';
  $('resume-name').textContent = local.title || 'Untitled dashboard';
  $('resume-step').textContent = local.step;
  $('resume-widget').textContent = local[local.selected] || widgets[local.selected].title;
  $('resume-panel').textContent = local.panel ? 'Open' : 'Closed';
  const drafts = draftCount();
  $('resume-drafts').hidden = !drafts;
  $('resume-drafts').textContent = `${drafts} unfinished ${drafts === 1 ? 'draft' : 'drafts'}`;
  $('resume-adjustment').textContent = local.adjustment || 'None';
  const unfinished = local.order.flatMap(id => {
    const name = local[draftKey(id)];
    const range = local[draftRangeKey(id)];
    if (name === null && range === null) return [];
    return [widgets[id].title + ' · ' + [name === '' ? '(empty name)' : name, range].filter(value => value !== null).join(' · ')];
  });
  $('draft-detail').hidden = !unfinished.length;
  $('draft-detail').textContent = unfinished.join(' / ');
  render();
  renderDeviceViews($('resume-devices'));
  $('resume-open').focus();
}

function absorb(remote) {
  const result = merge(base.state, local, remote.state);
  if (result.conflicts.length) {
    conflict = { ...result, remote, merged: fields.filter(key =>
      !Object.hasOwn(viewOf(local), key) &&
      !result.conflicts.some(item => item.key === key) &&
      !equal(result.state[key], base.state[key])) };
    notice = 'Both versions are available for review.';
    persist();
    status();
    if (!$('editor').hidden && !previewing()) showConflict();
    return false;
  }
  const changed = !equal(local, result.state);
  base = remote;
  local = result.state;
  persist();
  if (changed) {
    notice = 'Shared dashboard changes synced.';
    if (!$('editor').hidden && !previewing()) {
      const active = document.activeElement;
      const position = window.scrollY;
      const selection = active?.id === 'adjustment' ? [active.selectionStart, active.selectionEnd] : null;
      render();
      if (active?.id && !active.isConnected) {
        const replacement = $(active.id);
        replacement?.focus({ preventScroll: true });
        if (replacement && selection) replacement.setSelectionRange(...selection);
      }
      window.scrollTo({ top: position, behavior: 'instant' });
    }
  }
  return true;
}

function display(key, value) {
  if (key === 'order') return value.map(id => widgets[id].title).join(' → ');
  return value === null ? '(No draft)' : value || '(Empty)';
}

function showConflict() {
  $('merge-summary').textContent = conflict.merged?.length
    ? `Already combined: ${conflict.merged.map(key => labels[key]).join(', ')}.`
    : 'There are no other edits to combine.';
  $('choices').replaceChildren(...conflict.conflicts.map(({ key, local: mine, remote, base: original }) => {
    const group = element('fieldset');
    group.append(element('legend', '', labels[key] ?? key));
    group.append(element('p', 'merge-base', `Shared starting value: ${display(key, original)}`));
    const options = element('div', 'merge-options');
    const preview = element('output', 'merge-preview', 'Choose a version to preview the result.');
    for (const [name, value, text] of [['local', mine, device], ['remote', remote, conflict.remote.device || 'Server checkpoint']]) {
      const label = element('label', 'merge-option');
      const radio = element('input');
      radio.type = 'radio';
      radio.name = key;
      radio.value = name;
      radio.required = true;
      radio.onchange = () => { preview.value = `Result: ${display(key, value)}`; };
      const copy = element('span');
      copy.append(element('strong', '', text), element('span', 'merge-value', display(key, value)));
      label.append(radio, copy);
      options.append(label);
    }
    group.append(options, preview);
    return group;
  }));
  if (!$('conflict').open) $('conflict').showModal();
}

function paintActivity() {
  const items = new Map();
  for (const item of [...events, ...(conflict?.remote.events ?? base?.events ?? [])]) items.set(item.id, item);
  const text = { synced: 'Checkpoint synced', resumed: 'Workspace resumed', offline: 'Saved offline', resolved: 'Conflict resolved', restored: 'Checkpoint restored' };
  $('events').replaceChildren(...[...items.values()].sort((a, b) => b.at.localeCompare(a.at)).map(item => {
    const row = element('li');
    const description = item.type === 'restored' ? `Restored checkpoint r${item.source}` : text[item.type];
    row.append(element('strong', '', description), element('span', '', item.device));
    const time = element('time', '', new Date(item.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
    time.dateTime = item.at;
    row.append(time);
    return row;
  }));
  if (!items.size) $('events').append(element('li', '', 'Checkpoint events will appear here as you work.'));
}

const online = () => !offline && navigator.onLine && !serverUnavailable;
const hasLocalChanges = () => base && local && !equal(base.state, local);

function acceptHistory(result) {
  if (result.revision < historyRevision) return;
  historyRevision = result.revision;
  sharedHistory = result.checkpoints;
  persist();
}

async function refreshHistory() {
  if (offline || !navigator.onLine) return '';
  try {
    const response = await request('/api/history');
    if (response.status === 401) { unlock(); return ''; }
    if (!response.ok) throw new Error('Unavailable');
    acceptHistory(await response.json());
    return '';
  } catch {
    return 'Shared history is unavailable. Saved previews and backups are still available here.';
  }
}

async function keepRecoveryCopy() {
  if (!hasLocalChanges()) return true;
  if (!recoveryCopies.some(copy => equal(copy.state, local))) {
    recoveryCopies = [{ id: newId(), state: local, device, savedAt: new Date().toISOString() }, ...recoveryCopies].slice(0, 5);
  }
  // Persist even when reusing a copy. Its first write may have failed.
  return persist();
}

async function restoreShared(entry) {
  if (restoring) return;
  if (!online()) return { message: 'Go online before restoring a shared checkpoint.' };
  restoring = true;
  try {
    await activeSync;
    if (conflict || flight || !$('signin').hidden) {
      return { message: 'Finish syncing or resolve the conflict before restoring a checkpoint.' };
    }
    if (!await keepRecoveryCopy()) return { message: 'Could not save a recovery copy. Your current edits are still open.' };
    if (restoreRequest?.source !== entry.revision || restoreRequest.base !== historyRevision) {
      restoreRequest = { base: historyRevision, source: entry.revision, device, deviceId, id: newId() };
      await persist();
    }
    const response = await request('/api/history/restore', 'POST', restoreRequest);
    if (response.status === 401) { unlock(); return; }
    if (response.status === 409 || response.status === 404) {
      restoreRequest = null;
      const result = await response.json();
      if (Array.isArray(result.checkpoints)) acceptHistory(result);
      persist();
      return {
        resetPreview: true,
        message: response.status === 409
          ? 'The shared workspace changed. Review the updated list and choose a checkpoint again.'
          : 'This checkpoint is no longer available. Choose another version.'
      };
    }
    if (!response.ok) throw new Error('Restore failed');
    base = await response.json();
    local = base.state;
    undoDraft = null;
    checkpointIntent = null;
    restoreRequest = null;
    serverUnavailable = false;
    await persist();
    openEditor(base.revision === historyRevision + 1
      ? `Restored checkpoint r${entry.revision}. The restored version is available on other devices.`
      : 'The restore was saved. A newer shared checkpoint is now open.');
    return { close: true };
  } catch {
    return { message: 'Could not confirm the restore. Your edits are still open. Try again when connected.' };
  } finally {
    restoring = false;
  }
}

async function recoverLocal(entry) {
  restoring = true;
  try {
    await activeSync;
    if (conflict || flight || !$('signin').hidden) return { message: 'Finish syncing or resolve the conflict first.' };
    if (!await keepRecoveryCopy()) return { message: 'Could not save a recovery copy. Your current edits are still open.' };
    const original = local;
    local = migrateState(entry.state);
    if (!await persist()) {
      local = original;
      persist();
      return { message: 'Could not save the opened version on this device. Your current edits are still open.' };
    }
    undoDraft = null;
    openEditor('Opened a recovery copy. Your changes will sync when connected.');
    return { close: true };
  } finally {
    restoring = false;
    sync();
  }
}

async function pinCheckpoint() {
  if (previewing()) return { message: 'Resume editing first to save a checkpoint.' };
  change({}, 'pinned');
  if (!await saved) return { message: 'Local storage is unavailable. Try syncing while connected.' };
  if (online()) {
    await activeSync;
    await sync();
    await refreshHistory();
  }
  return { message: checkpointIntent?.kind === 'pinned' || flight?.kind === 'pinned'
    ? 'Checkpoint queued. It will appear in shared history after syncing.'
    : 'Checkpoint saved.' };
}

const historyUI = createHistoryUI({
  read: () => ({
    current: local, history: sharedHistory, historyRevision, copies: recoveryCopies,
    pending: hasLocalChanges(), online: online(), conflict, flight,
    pinning: checkpointIntent?.kind === 'pinned' || flight?.kind === 'pinned'
  }),
  refresh: refreshHistory,
  pin: pinCheckpoint,
  restore: restoreShared,
  recover: recoverLocal,
  paintActivity
});

async function uploadActivity() {
  const queued = [...events].reverse();
  for (const event of queued) {
    if (offline || !navigator.onLine) break;
    const response = await request('/api/activity', 'POST', event);
    if (response.status === 401) { unlock(); break; }
    if (!response.ok) break;
    const result = await response.json();
    base = { ...base, events: result.events };
    events = events.filter(item => item.id !== event.id);
    await persist();
  }
  if ($('activity').open) paintActivity();
}

async function sync() {
  if (!local || $('editor').hidden || previewing() || busy || restoring || conflict || offline || !navigator.onLine) return;
  busy = true;
  let done;
  activeSync = new Promise(resolve => { done = resolve; });
  const startedAt = base.revision;
  status();
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (offline || !navigator.onLine) break;
      const pending = !equal(base.state, local);
      if (!flight && (pending || checkpointIntent)) {
        flight = { base: base.revision, state: local, id: newId(), device, deviceId };
        if (checkpointIntent) {
          flight.kind = checkpointIntent.kind;
          flight.intent = checkpointIntent.id;
        }
        await persist();
      }
      const sent = flight;
      const response = sent ? await request('/api/checkpoint', 'PUT', sent) : await request();
      if (response.status === 401) { unlock(); break; }
      if (!response.ok && response.status !== 409) throw new Error('Sync unavailable');
      const latest = await response.json();
      // Compare against this device's acknowledged navigation. A different device's
      // selection must neither move this editor nor create a new outgoing write.
      const acknowledgedView = viewOf(response.ok && sent ? sent.state : base.state);
      const remote = { ...latest, state: { ...latest.state, ...acknowledgedView } };
      serverUnavailable = false;
      offlineRecorded = false;
      if (response.ok && sent) {
        flight = null;
        if (sent.intent === checkpointIntent?.id) checkpointIntent = null;
        if (remote.revision > sent.base + 1) {
          base = { ...base, state: sent.state };
          if (!absorb(remote)) break;
        } else base = remote;
        notice = 'Your checkpoint is available on other devices.';
        await persist();
        if (equal(base.state, local) && !checkpointIntent) break;
      } else if (remote.revision !== base.revision || sent) {
        flight = null;
        if (!absorb(remote) || (equal(base.state, local) && !checkpointIntent)) break;
      } else {
        base = remote;
        break;
      }
    }
    if (!conflict && !$('editor').hidden && events.length) await uploadActivity();
  } catch {
    serverUnavailable = true;
    notice = 'Could not reach the server. Sync will retry automatically.';
  } finally {
    busy = false;
    status();
    if ($('handoff').open) renderDeviceViews($('handoff-devices'));
    done();
    if (base.revision !== startedAt && !$('history-pane').hidden && $('activity').open) {
      refreshHistory().then(historyUI.update);
    }
  }
}

async function enterWorkspace(button, join) {
  button.disabled = true;
  const errorBox = button.id === 'home-try' ? $('home-error') : button.id === 'new-demo' ? $('new-demo-error') : $('login-error');
  errorBox.textContent = '';
  try {
    if (local && !(await persist())) throw new Error('Save a backup before leaving this workspace.');
    const response = join ? await request('/api/join', 'POST', { token: inviteToken })
      : await request('/api/workspaces', 'POST', {});
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    const next = '/?workspace=' + result.workspace;
    if (join) location.replace(next);
    else location.assign(next);
  } catch (error) {
    errorBox.textContent = error.message === 'Failed to fetch' ? 'Reconnect and try again.' : error.message;
    button.disabled = false;
  }
}
for (const id of ['home-try', 'try-demo', 'new-demo', 'join-demo']) {
  $(id).onclick = () => enterWorkspace($(id), id === 'join-demo');
}

$('preview-resume').onclick = () => {
  $('preview-result').textContent = $('preview-draft').value || '(Empty widget name)';
  $('preview-caption').textContent = 'Widget name restored from Laptop';
};
$('preview-draft').oninput = () => {
  $('preview-result').textContent = '1 unfinished draft';
  $('preview-caption').textContent = 'Last edited on Laptop';
};

$('login').onsubmit = async event => {
  event.preventDefault();
  const submit = event.target.querySelector('.primary');
  submit.disabled = true;
  $('login-error').textContent = '';
  try {
    const response = await request('/api/session', 'POST', { key: $('key').value });
    const remote = await response.json();
    if (!response.ok) throw new Error(remote.message);
    device = $('device').value.trim() || deviceDefault;
    history.replaceState(null, '', workspaceURL);
    activate(remote);
    $('key').value = '';
    showKey(false);
  } catch (error) {
    $('login-error').textContent = error.message === 'That workspace key did not match.' ? error.message : 'Could not connect. Try again when the server is available.';
  } finally { submit.disabled = false; }
};

function showKey(visible) {
  $('key').type = visible ? 'text' : 'password';
  $('toggle-key').textContent = visible ? 'Hide' : 'Show';
  $('toggle-key').setAttribute('aria-label', visible ? 'Hide workspace key' : 'Show workspace key');
  $('toggle-key').setAttribute('aria-pressed', String(visible));
}

$('toggle-key').onclick = () => showKey($('key').type === 'password');
function renderDeviceViews(container) {
  const devices = (base?.views ?? []).filter(entry => entry.id !== deviceId);
  const signature = JSON.stringify([Boolean(conflict), devices]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  container.replaceChildren();
  for (const entry of devices) {
    const resume = button(`Resume from ${entry.name}`, () => {
      if (conflict) return;
      change(viewOf(entry.view));
      if ($('handoff').open) $('handoff').close();
      logActivity('resumed');
      openEditor(`Resumed ${entry.name}’s view at ${entry.view.step}.`);
      restoreEditingFocus();
      sync();
    }, 'quiet');
    resume.disabled = Boolean(conflict);
    container.append(resume, element('small', '', `${entry.view.step} · ${widgets[entry.view.selected].title}`));
  }
}

function isLocalAddress(hostname) {
  return ['localhost', '[::1]', '0.0.0.0'].includes(hostname) || hostname.startsWith('127.') || hostname.endsWith('.localhost');
}

let phoneOrigin = location.origin;
let currentHandoff = workspaceURL;
function drawHandoffQR(url) {
  const canvas = $('handoff-qr');
  canvas.hidden = true;
  if (isLocalAddress(new URL(url).hostname)) return false;
  const code = qrcode(0, 'M');
  code.addData(url, 'Byte');
  code.make();
  const modules = code.getModuleCount();
  const unit = 8;
  const margin = 4;
  canvas.width = canvas.height = (modules + margin * 2) * unit;
  const drawing = canvas.getContext('2d');
  drawing.fillStyle = '#fff';
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  drawing.fillStyle = '#142e57';
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (code.isDark(row, col)) drawing.fillRect((col + margin) * unit, (row + margin) * unit, unit, unit);
    }
  }
  canvas.hidden = false;
  return true;
}

function setHandoffLink(source) {
  currentHandoff = source;
  const url = new URL(source.pathname + source.search + source.hash, phoneOrigin);
  $('handoff-url').value = url.href;
  const label = url.hash.startsWith('#checkpoint=') ? 'Offline checkpoint link'
    : url.hash.startsWith('#invite=') ? 'One-use invite' : 'Workspace link';
  $('handoff-label').textContent = label;
  $('handoff-qr').setAttribute('aria-label', 'QR code for ' + label.toLowerCase());
  const scannable = drawHandoffQR(url.href);
  $('handoff-help').textContent = !scannable
    ? 'Your phone needs a reachable address. Enter the HTTPS address of the tunnel connected to this StateSync server.'
    : !workspace ? 'Scan with your phone camera and enter the same workspace key.'
    : url.hash.startsWith('#checkpoint=') ? 'This link contains your dashboard and drafts. Share it only with the person who should read them.'
    : url.hash ? 'Scan or share this invite, then tap Join this workspace on the other device.'
    : 'This link reopens the workspace on devices that have already joined.';
}

$('phone-address-form').hidden = !isLocalAddress(location.hostname);
$('phone-address').oninput = event => event.target.setCustomValidity('');
$('phone-address-form').onsubmit = event => {
  event.preventDefault();
  const input = $('phone-address');
  const address = new URL(input.value);
  if (address.protocol !== 'https:' || isLocalAddress(address.hostname) || address.username || address.password ||
      address.pathname !== '/' || address.search || address.hash) {
    input.setCustomValidity('Enter just the public HTTPS address of your StateSync server.');
    input.reportValidity();
    return;
  }
  phoneOrigin = address.origin;
  setHandoffLink(currentHandoff);
  $('handoff-status').textContent = workspace && accessRole === 'owner' && !currentHandoff.hash
    ? 'For a new phone, choose Create one-use invite.' : 'Phone address updated.';
};

$('handoff-button').onclick = () => {
  inviteGeneration++;
  setHandoffLink(workspaceURL);
  $('handoff-share').hidden = typeof navigator.share !== 'function';
  $('handoff-status').textContent = '';
  $('pair-expiry').textContent = '';
  $('pair-device').hidden = !workspace || accessRole !== 'owner';
  $('pair-device').disabled = offline || !navigator.onLine;
  $('pair-device').textContent = 'Create one-use invite';
  if (workspace && accessRole === 'editor') $('pair-expiry').textContent = 'The device that created this workspace can invite a new device.';
  const pending = !equal(local, base.state) || Boolean(flight || conflict);
  $('handoff-pending').hidden = !pending;
  $('handoff-pending').textContent = 'Other devices can see the last synced checkpoint. Carry your current edits as a backup file or reconnect to sync them.';
  $('carry-backup').hidden = !pending;
  $('carry-link').hidden = !pending;
  renderDeviceViews($('handoff-devices'));
  $('handoff').showModal();
  if (workspace && accessRole === 'owner' && !offline && navigator.onLine) $('pair-device').click();
};
$('carry-backup').onclick = () => $('download-backup').click();
$('carry-link').onclick = () => {
  const url = new URL(workspaceURL);
  url.hash = new URLSearchParams({ checkpoint: encodeCarry(local) });
  if (phoneOrigin.length + url.pathname.length + url.search.length + url.hash.length > 1100) {
    $('handoff-status').textContent = 'This checkpoint is too large for a readable QR code. Use Download offline edits.';
    return;
  }
  inviteGeneration++;
  setHandoffLink(url);
  $('handoff-help').textContent = 'This link contains your dashboard and drafts. Share it only with the person who should read them.';
  $('pair-expiry').textContent = '';
  $('handoff-status').textContent = 'Open on a paired device to preview and accept. For offline use, open the workspace on that device once while online.';
};
$('pair-device').onclick = async () => {
  const generation = ++inviteGeneration;
  $('pair-device').disabled = true;
  try {
    const response = await request('/api/invite', 'POST', {});
    const invite = await response.json();
    if (generation !== inviteGeneration) return;
    if (!response.ok) throw new Error(invite.message);
    const url = new URL(workspaceURL);
    url.hash = new URLSearchParams({ invite: invite.token });
    setHandoffLink(url);
    const until = new Date(invite.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('pair-expiry').textContent = 'One device can join until ' + until + '. Creating another invite replaces it.';
    $('pair-device').textContent = 'Replace invite';
    setTimeout(() => {
      if (generation !== inviteGeneration) return;
      setHandoffLink(workspaceURL);
      $('pair-expiry').textContent = 'Invite expired. Create another to pair a new device.';
      $('pair-device').textContent = 'Create one-use invite';
    }, Math.max(0, invite.expires - Date.now()));
  } catch (error) {
    $('handoff-status').textContent = error.message || 'Reconnect to create an invite.';
  } finally {
    if (generation === inviteGeneration) $('pair-device').disabled = false;
  }
};
$('handoff-close').onclick = () => $('handoff').close();
$('handoff-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('handoff-url').value);
    $('handoff-status').textContent = $('handoff-label').textContent + ' copied.';
  } catch {
    $('handoff-url').select();
    $('handoff-url').focus();
    $('handoff-status').textContent = 'Select and copy the workspace link.';
  }
};
$('handoff-share').onclick = async () => {
  try {
    await navigator.share({ title: 'StateSync workspace', url: $('handoff-url').value });
  } catch (error) {
    if (error.name !== 'AbortError') $('handoff-status').textContent = 'Sharing is unavailable. Copy the link instead.';
  }
};

function restoreEditingFocus() {
  const selection = local.textSelection;
  const input = selection && $(selection.field);
  if (input && input.getClientRects().length) {
    input.focus({ preventScroll: true });
    input.setSelectionRange(selection.start, selection.end, selection.direction);
  } else {
    $(`select-${local.selected}`)?.focus({ preventScroll: true });
  }
}

function captureSelection(event) {
  const input = event.target;
  if (!local || previewing() || conflict || $('editor').hidden || input !== document.activeElement ||
      !['title', 'widget-label', 'adjustment'].includes(input.id)) return;
  change({ textSelection: { field: input.id, start: input.selectionStart, end: input.selectionEnd,
    direction: input.selectionDirection || 'none' } });
}
for (const type of ['input', 'select', 'keyup', 'pointerup']) {
  document.addEventListener(type, captureSelection);
}

$('resume-open').onclick = () => {
  logActivity('resumed');
  openEditor(`Resumed ${local.title || 'the dashboard'} at ${local.step}.`);
  if (!conflict) {
    const selected = $(`select-${local.selected}`);
    restoreEditingFocus();
    if (!reducedMotion.matches) {
      selected.closest('.card').classList.add('restored-widget');
      if (local.panel) revealSheet();
    }
  }
  sync();
};
$('locked-backup').onclick = () => $('download-backup').click();
async function loadAccess() {
  const response=await request('/api/access');
  const result=await response.json();
  if (!response.ok) throw new Error(result.message);
  const select=$('access-limit');
  const value=result.max == null ? '' : String(result.max);
  if (value && ![...select.options].some(option=>option.value===value)) select.add(new Option(value,value));
  select.value=value;
  $('access-status').textContent=result.count + (result.count===1?' participant':' participants');
  const people=[...result.accounts.map(person=>({...person,type:'account'})),...result.guests.map(person=>({...person,type:'guest'}))];
  $('access-list').replaceChildren(...people.map(person=>{
    const row=element('li','access-person');
    const info=element('span','access-person-info');
    const role=person.role==='owner'?'Owner':person.type==='guest'?'Guest device':'Member';
    const seen=person.last_seen ? (Date.now()-Number(person.last_seen)<45000?'Active':'Recently seen') : 'Offline';
    info.append(element('strong','',person.label || 'Guest'),element('small','',role+' · '+seen));
    row.append(info);
    if (person.role!=='owner') {
      const remove=button('Remove',async()=>{
        remove.disabled=true;
        try {
          const response=await request('/api/access','POST',{action:'remove',type:person.type,id:person.id});
          const result=await response.json();
          if (!response.ok) throw new Error(result.message);
          await loadAccess();
        } catch(error) { $('access-status').textContent=error.message; remove.disabled=false; }
      },'quiet');
      row.append(remove);
    }
    return row;
  }));
}
$('access-button').onclick=async()=>{
  $('access-dialog').showModal();
  try {await loadAccess();} catch(error){$('access-status').textContent=error.message;}
};
$('access-close').onclick=()=>$('access-dialog').close();
$('access-limit-form').onsubmit=async event=>{
  event.preventDefault();
  const submit=event.submitter; submit.disabled=true;
  try {
    const value=$('access-limit').value;
    const response=await request('/api/access','POST',{action:'limit',max:value ? Number(value) : null});
    const result=await response.json();
    if (!response.ok) throw new Error(result.message);
    await loadAccess();
    $('access-status').textContent+=' · Limit saved';
  } catch(error){$('access-status').textContent=error.message;}
  finally {submit.disabled=false;}
};
$('activity-button').onclick = () => { historyUI.open('events'); sync(); };
$('open-history').onclick = () => historyUI.open('checkpoints');
$('widget-range').replaceChildren(...ranges.map(range => element('option', '', range)));
$('title').oninput = event => change({ title: event.target.value });
$('widget-label').oninput = event => {
  change({ [draftKey(local.selected)]: event.target.value });
  renderDraft();
};
$('widget-range').onchange = event => {
  change({ [draftRangeKey(local.selected)]: event.target.value });
  renderDraft();
};
$('apply').onclick = () => {
  const id = local.selected;
  const name = draftKey(id);
  const period = draftRangeKey(id);
  undoDraft = null;
  change({ [id]: local[name] ?? local[id], [name]: null, [rangeKey(id)]: local[period] ?? local[rangeKey(id)], [period]: null }, 'settings');
  render({ focus: 'widget-label' });
};
$('discard-draft').onclick = () => {
  const id = local.selected;
  const name = draftKey(id);
  const period = draftRangeKey(id);
  undoDraft = { widget: id, values: { [name]: local[name], [period]: local[period] } };
  change({ [name]: null, [period]: null });
  render({ focus: 'undo-draft' });
};
$('undo-draft').onclick = () => {
  if (undoDraft?.widget !== local.selected) return;
  change(undoDraft.values);
  undoDraft = null;
  render({ focus: 'widget-label' });
};
$('panel').onclick = () => {
  if (local.panel) { closeSheet(); return; }
  change({ panel: true });
  render({ focus: mobile.matches ? 'widget-label' : 'panel' });
  revealSheet();
};
$('network').onclick = () => {
  offline = !offline;
  if (offline) offlineRecorded = false;
  notice = offline ? 'New edits will stay on this device until you reconnect.' : 'Connection restored. Checking for pending changes.';
  $('demo-menu').open = false;
  $('demo-menu').querySelector('summary').focus();
  persist();
  status();
  historyUI.update();
  if (!offline) sync();
};
$('retry').onclick = () => conflict ? showConflict() : sync();
$('reset').onclick = () => {
  if (conflict) { showConflict(); return; }
  if (window.confirm('Reset the shared demo dashboard and its drafts?')) {
    undoDraft = null;
    change(workspace ? demoSeed : seed, 'reset');
    render({ restoreScroll: true });
  }
};
$('later').onclick = () => $('conflict').close();
$('resolution').onsubmit = event => {
  event.preventDefault();
  const choices = new FormData(event.currentTarget);
  const next = { ...conflict.state };
  for (const item of conflict.conflicts) next[item.key] = choices.get(item.key) === 'local' ? item.local : item.remote;
  base = conflict.remote;
  local = next;
  conflict = null;
  undoDraft = null;
  checkpointIntent = { kind: 'resolved', id: newId() };
  $('conflict').close();
  notice = 'Conflict resolved. Checking the shared checkpoint.';
  logActivity('resolved');
  render();
  sync();
};
window.addEventListener('scroll', () => {
  if (local && !mobile.matches && !conflict && !$('editor').hidden && !previewing()) {
    change({ scroll: Math.max(0, Math.min(100000, Math.round(window.scrollY))) });
  }
}, { passive: true });
window.addEventListener('online', () => { historyUI.update(); sync(); });
window.addEventListener('offline', () => { status(); historyUI.update(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
let presenceBusy = false;
async function updatePresence() {
  if (!workspace || !local || $('presence-card').hidden || document.hidden || presenceBusy) return;
  if (offline || !navigator.onLine) {
    $('presence-count').textContent = '';
    $('presence-status').textContent = 'Offline · presence unavailable';
    $('presence-list').replaceChildren();
    return;
  }
  presenceBusy = true;
  try {
    const response = await request('/api/presence','POST',{session:documentId,device});
    if (!response.ok) throw new Error('Presence unavailable');
    const {participants,serverTime} = await response.json();
    $('presence-count').textContent = participants.filter(person => serverTime - Number(person.last_seen) < 45000).length + ' active';
    $('presence-status').textContent = 'Updates while this workspace is open';
    $('presence-list').replaceChildren(...participants.map(person => {
      const item=element('li','presence-person');
      const avatar=element('span','presence-avatar');
      if (person.picture) {
        const image=element('img');
        image.src=person.picture;
        image.alt='';
        image.referrerPolicy='no-referrer';
        image.onerror=()=>{avatar.textContent=person.display_name[0].toUpperCase();};
        avatar.append(image);
      } else avatar.textContent=person.display_name[0].toUpperCase();
      const detail=element('span','presence-detail');
      const name=person.display_name+(person.current?' (you)':'');
      const state=serverTime-Number(person.last_seen)<45000?'Active':'Recently seen';
      detail.append(element('strong','',name),element('small','',person.device+' · '+state));
      item.append(avatar,detail);
      return item;
    }));
  } catch {
    $('presence-status').textContent = 'Presence temporarily unavailable';
  } finally { presenceBusy = false; }
}
setInterval(updatePresence, 15000);
window.addEventListener('online',updatePresence);
document.addEventListener('visibilitychange',()=>{if (!document.hidden) updatePresence();});
setInterval(sync, 4000);

function previewCarriedCheckpoint() {
  if (!carryToken) return;
  try {
    historyUI.previewCarry(decodeCarry(carryToken));
  } catch {
    historyUI.open('checkpoints');
    $('history-status').textContent = 'This checkpoint link is unreadable. Ask for a new link or a backup file.';
  }
  carryToken = null;
}

function activate(remote) {
  serverUnavailable = false;
  if (!base) { base = remote; local = remote.state; }
  if (!flight && !conflict) {
    const current = { ...remote, state: { ...remote.state, ...viewOf(base.state) } };
    if (base.revision !== remote.revision) absorb(current);
    else base = current;
  }
  if ((workspace && accessRole === 'editor') || remote.revision || !equal(base.state, local) || flight || conflict) showResume();
  else openEditor('Your first checkpoint is ready to edit.');
  persist();
  previewCarriedCheckpoint();
  sync();
}

async function start() {
  const params = new URLSearchParams(location.search);
  if (params.has('library')) return;
  if (!workspace && !carryToken && !params.has('shared') && !params.has('workspaces')) {
    $('loading').hidden = true;
    $('product-home').hidden = false;
    document.title = 'StateSync | Switch devices. Keep your place.';
    if (location.hash === '#how-it-works') $('how-it-works').scrollIntoView();
    return;
  }
  if (inviteToken) { unlock(); return; }
  try {
    const cached = await readCache();
    const cachedLocal = migrateState(cached?.local);
    const cachedBase = migrateState(cached?.base?.state);
    if (validState(cachedLocal) && validState(cachedBase)) {
      device = cached.device || deviceDefault;
      deviceId = cached.deviceId || deviceId;
      local = cachedLocal;
      base = { ...cached.base, state: cachedBase };
      flight = cached.flight ? { ...cached.flight, state: migrateState(cached.flight.state), device: cached.flight.device || device } : null;
      ({ conflict, events = [], offline = false, offlineRecorded = false } = cached);
      ({ sharedHistory = [], historyRevision = 0, recoveryCopies = [], checkpointIntent, restoreRequest } = cached);
      localReady = true;
    }
  } catch { storageError = true; }
  if (!workspace && !carryToken && !new URLSearchParams(location.search).has('shared')) { unlock(); return; }
  if (local && (offline || !navigator.onLine)) { showResume(); previewCarriedCheckpoint(); return; }
  try {
    const response = await request();
    if (response.status === 401) { unlock(); return; }
    if (response.ok) { activate(await response.json()); return; }
  } catch { /* Use the existing local checkpoint when offline. */ }
  serverUnavailable = true;
  if (local) { showResume(); previewCarriedCheckpoint(); }
  else unlock();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/worker.js').catch(() => {});
await setupAccounts({workspace, hasState:()=>Boolean(local), adopt:adoptGuestCache, flush:async()=>{
  if (!local) return true;
  await activeSync;
  await sync();
  return !flight && !conflict && !checkpointIntent && equal(local,base.state);
}, prepare:async()=>{
  if (local && !await persist()) throw new Error('Save a checkpoint backup before leaving this workspace.');
}});
start();
