import { draftKey, draftRangeKey, equal, rangeKey, validState, widgets } from '/model.js';

export const countDrafts = state => state.order.filter(id =>
  state[draftKey(id)] !== null || state[draftRangeKey(id)] !== null).length;

const reasons = {
  autosave: 'Autosaved', saved: 'Saved', pinned: 'Saved manually',
  settings: 'Widget settings applied', reconnected: 'Synced after offline editing',
  resolved: 'Conflict resolved', reset: 'Dashboard reset', restored: 'Restored from history'
};
const formatTime = value => value
  ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  : 'Time unavailable';

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function changesFrom(current, target) {
  const differences = [];
  function compare(label, before, after) {
    if (!equal(before, after)) differences.push({ label, before, after });
  }
  compare('Dashboard title', current.title, target.title);
  compare('Workflow', current.step, target.step);
  compare('Selected widget', widgets[current.selected].title, widgets[target.selected].title);
  compare('Widget order', current.order.map(id => widgets[id].title).join(' → '), target.order.map(id => widgets[id].title).join(' → '));
  compare('Settings panel', current.panel ? 'Open' : 'Closed', target.panel ? 'Open' : 'Closed');
  compare('Scroll position', `${current.scroll} px`, `${target.scroll} px`);
  compare('Revenue adjustment', current.adjustment, target.adjustment);
  for (const [id, widget] of Object.entries(widgets)) {
    compare(`${widget.title} name`, current[id], target[id]);
    compare(`${widget.title} reporting period`, current[rangeKey(id)], target[rangeKey(id)]);
    compare(`${widget.title} unfinished name`, current[draftKey(id)], target[draftKey(id)]);
    compare(`${widget.title} unfinished reporting period`, current[draftRangeKey(id)], target[draftRangeKey(id)]);
  }
  return differences;
}

function comparison(current, target) {
  const changes = changesFrom(current, target);
  const section = node('section', '', 'restore-changes');
  section.append(node('h4', changes.length ? `What will change (${changes.length})` : 'Matches your current editor'));
  if (!changes.length) return section;
  const table = node('table');
  table.setAttribute('aria-label', 'Changes compared with your current editor');
  const header = table.createTHead().insertRow();
  for (const name of ['Setting', 'Now', 'After restore']) header.append(node('th', name));
  const body = table.createTBody();
  const value = raw => raw === null ? 'No draft' : raw === '' ? 'Empty' : raw;
  for (const { label, before, after } of changes) {
    const row = body.insertRow();
    const field = node('th', label);
    field.scope = 'row';
    row.append(field, node('td', value(before)), node('td', value(after)));
  }
  section.append(table);
  return section;
}

export function createHistoryUI({ read, refresh, pin, restore, recover, paintActivity }) {
  const $ = id => document.getElementById(id);
  let selection;
  let mode = 'events';
  let feedback = '';
  let working = false;
  const dialog = $('activity');

  function select(entry, type) {
    selection = { entry, type };
    feedback = '';
    render();
    $('checkpoint-preview').querySelector('h3')?.focus();
  }

  function rows(list, entries, type) {
    list.replaceChildren(...entries.map(entry => {
      const row = node('li');
      const name = node('strong', entry.state.title || 'Untitled dashboard');
      const detail = type === 'shared' ? (reasons[entry.kind] || 'Saved') : 'Stored on this device';
      const meta = node('span', `${detail} · ${entry.device || 'Device unknown'}`);
      const drafts = countDrafts(entry.state);
      const time = node('span', `${formatTime(entry.savedAt)} · ${entry.state.step}${drafts ? ` · ${drafts} draft${drafts === 1 ? '' : 's'}` : ''}`);
      const key = entry.id ?? entry.revision;
      const active = selection?.type === type && (selection.entry.id ?? selection.entry.revision) === key;
      const preview = node('button', active ? 'Previewing' : 'Preview', 'quiet');
      preview.type = 'button';
      preview.dataset.historyFocus = `${type}-${key}`;
      preview.setAttribute('aria-label', `Preview ${name.textContent}, ${formatTime(entry.savedAt)}`);
      preview.setAttribute('aria-pressed', String(active));
      preview.onclick = () => select(entry, type);
      const copy = node('div');
      copy.append(name, meta, time);
      row.append(copy, preview);
      return row;
    }));
  }

  function preview(details) {
    const area = $('checkpoint-preview');
    area.hidden = !selection;
    area.replaceChildren();
    if (!selection) return;
    const { entry, type } = selection;
    const state = entry.state;
    const heading = node('h3', state.title || 'Untitled dashboard');
    heading.tabIndex = -1;
    const tag = type === 'shared' ? `Checkpoint r${entry.revision}` :
      type === 'carry' ? 'Offline handoff preview' : type === 'file' ? 'Backup file preview' : 'Local recovery preview';
    const info = node('p', tag, 'muted');
    const fields = node('dl');
    const field = (label, value) => {
      const row = node('div');
      row.append(node('dt', label), node('dd', value));
      fields.append(row);
    };
    field('Workflow', state.step);
    field('Selected widget', state[state.selected] || widgets[state.selected].title);
    field('Widget order', state.order.map(id => state[id] || widgets[id].title).join(' → '));
    field('Settings', state.panel ? 'Open' : 'Closed');
    field('Revenue adjustment', state.adjustment || 'None');
    const drafts = state.order.filter(id => state[draftKey(id)] !== null || state[draftRangeKey(id)] !== null);
    for (const id of drafts) {
      const name = state[draftKey(id)] ?? state[id];
      const range = state[draftRangeKey(id)] ?? state[rangeKey(id)];
      field(`${state[id] || widgets[id].title} draft`, `${name || 'Blank name'} · ${range}`);
    }
    if (!drafts.length) field('Unfinished drafts', 'None');
    const action = node('button', type === 'shared' ? 'Restore checkpoint' : 'Open in editor', 'primary');
    action.type = 'button';
    action.dataset.historyFocus = 'apply-preview';
    const current = type === 'shared' && entry.revision === details.historyRevision;
    const explanation = details.conflict ? 'Resolve the current conflict before replacing your working state.'
      : details.flight ? 'Wait for the current sync to finish before replacing your working state.'
      : type === 'shared' && !details.online ? 'Go online to restore a shared checkpoint.'
      : current ? 'This is the latest shared checkpoint.'
      : details.pending ? 'Your unsynced work will be kept as a recovery copy on this device.'
      : type === 'shared' ? 'Restoring saves a new shared checkpoint. Your newer work stays in history.'
      : 'Opening this version loads it into the editor. It will sync when a connection is available.';
    action.disabled = working || details.conflict || details.flight || (type === 'shared' && (current || !details.online));
    action.onclick = () => run(() => type === 'shared' ? restore(entry) : recover(entry));
    const back = node('button', 'Close preview', 'quiet');
    back.type = 'button';
    back.dataset.historyFocus = 'close-preview';
    back.onclick = () => { selection = null; render(); $('show-checkpoints').focus(); };
    const actions = node('div', '', 'history-actions');
    actions.append(action, back);
    const contents = node('details');
    contents.append(node('summary', 'Full checkpoint contents'), fields);
    area.append(heading, info, comparison(details.current, state), contents, node('p', explanation, 'muted'), actions);
  }

  function render() {
    if (!dialog.open || mode !== 'checkpoints') return;
    const focused = document.activeElement?.dataset.historyFocus;
    const details = read();
    $('history-status').textContent = feedback || (!details.online
      ? 'Offline. You can preview saved history and keep a backup on this device.'
      : 'Shared checkpoints can be reopened on any device.');
    $('pin-checkpoint').disabled = working || details.conflict || details.pinning;
    $('pin-checkpoint').textContent = details.pinning ? 'Checkpoint queued' : 'Save checkpoint';
    $('import-backup').disabled = working;
    $('recovery-section').hidden = !details.copies.length;
    rows($('recovery-list'), details.copies, 'local');
    const list = $('checkpoint-list');
    rows(list, details.history, 'shared');
    if (!details.history.length) list.append(node('li', 'Saved checkpoints will appear here after syncing.', 'muted'));
    preview(details);
    if (focused) {
      $('history-pane').querySelector(`[data-history-focus="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    }
  }

  async function run(action) {
    if (working) return;
    working = true;
    feedback = 'Working…';
    render();
    try {
      const outcome = await action();
      feedback = outcome?.message ?? '';
      if (outcome?.resetPreview) selection = null;
      if (outcome?.close) dialog.close();
    } catch {
      feedback = 'Could not complete that action. Try again.';
    } finally {
      working = false;
      render();
      if (dialog.open && feedback) $('history-status').focus({ preventScroll: true });
      else if (!dialog.open) document.getElementById('editor-heading').focus({ preventScroll: true });
    }
  }

  function show(nextMode) {
    mode = nextMode;
    $('show-events').setAttribute('aria-pressed', String(mode === 'events'));
    $('show-checkpoints').setAttribute('aria-pressed', String(mode === 'checkpoints'));
    $('events').hidden = mode !== 'events';
    $('history-pane').hidden = mode !== 'checkpoints';
    if (mode === 'events') paintActivity();
    else {
      render();
      refresh().then(message => {
        if (message) feedback = message;
        render();
      });
    }
  }

  $('history-status').tabIndex = -1;
  $('activity-close').onclick = () => dialog.close();
  $('show-events').onclick = () => show('events');
  $('show-checkpoints').onclick = () => show('checkpoints');
  $('pin-checkpoint').onclick = () => run(pin);
  $('download-backup').onclick = () => {
    const state = read().current;
    const file = new Blob([JSON.stringify({ format: 'statesync-backup', version: 1, state }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = node('a');
    link.href = url;
    link.download = 'statesync-backup.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    feedback = 'Backup downloaded. It includes the dashboard and any unfinished drafts.';
    render();
  };
  $('import-backup').onclick = () => $('backup-file').click();
  $('backup-file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error('File too large');
      const backup = JSON.parse(await file.text());
      if (backup?.format !== 'statesync-backup' || backup.version !== 1 || !validState(backup.state)) {
        throw new Error('Invalid backup');
      }
      select({ state: backup.state }, 'file');
    } catch {
      feedback = 'Choose a valid StateSync backup file.';
      render();
    }
  };
  return {
    update: render,
    previewCarry(state) {
      this.open('checkpoints');
      select({ state }, 'carry');
    },
    open(nextMode) {
      feedback = '';
      selection = null;
      if (!dialog.open) dialog.showModal();
      show(nextMode);
    }
  };
}
