export const widgets = {
  revenue: {
    title: 'Revenue',
    periods: [
      { value: 12440, change: '+5.8%', bars: [51, 71, 63, 72, 66, 81, 92] },
      { value: 48260, change: '+12.4%', bars: [27, 34, 30, 47, 44, 57, 50, 69, 61, 73, 76, 91] },
      { value: 136810, change: '+17.6%', bars: [19, 33, 31, 40, 36, 55, 63, 59, 67, 74, 83, 88] }
    ]
  },
  orders: {
    title: 'Orders',
    periods: [
      { value: 338, change: '+4.7%', bars: [40, 55, 61, 54, 78, 72, 75] },
      { value: 1284, change: '+8.2%', bars: [33, 28, 46, 37, 51, 56, 42, 64, 71, 63, 83, 78] },
      { value: 3615, change: '+13.1%', bars: [32, 43, 36, 47, 41, 57, 48, 61, 71, 63, 77, 85] }
    ]
  },
  conversion: {
    title: 'Conversion',
    periods: [
      { value: 4.1, change: '+0.3 pp', bars: [50, 61, 55, 71, 77, 73, 83] },
      { value: 3.6, change: '+0.4 pp', bars: [19, 35, 31, 52, 45, 53, 60, 50, 73, 68, 79, 85] },
      { value: 3.3, change: '+0.6 pp', bars: [27, 31, 40, 33, 47, 51, 46, 62, 65, 61, 73, 81] }
    ]
  }
};

export const steps = ['Data', 'Layout', 'Review'];
export const ranges = ['Last 7 days', 'Last 30 days', 'Last 90 days'];
export const seed = {
  title: 'Sales overview', order: Object.keys(widgets), revenue: 'Revenue', orders: 'Orders', conversion: 'Conversion',
  step: 'Layout', selected: 'revenue', panel: true, scroll: 0, textSelection: null,
  draftRevenue: null, draftOrders: null, draftConversion: null,
  adjustment: '',
  rangeRevenue: ranges[1], rangeOrders: ranges[1], rangeConversion: ranges[1],
  draftRangeRevenue: null, draftRangeOrders: null, draftRangeConversion: null
};

export const demoSeed = {
  ...seed, title: 'Quarterly sales review', selected: 'orders', adjustment: '125',
  draftOrders: 'Orders by region', draftRangeOrders: 'Last 90 days',
  textSelection: { field: 'widget-label', start: 9, end: 15, direction: 'forward' }
};

export const draftKey = id => `draft${id[0].toUpperCase()}${id.slice(1)}`;
export const rangeKey = id => `range${id[0].toUpperCase()}${id.slice(1)}`;
export const draftRangeKey = id => `draftRange${id[0].toUpperCase()}${id.slice(1)}`;
export const widgetData = (state, id) => widgets[id].periods[ranges.indexOf(state[rangeKey(id)])];
export const migrateState = state => state && { ...seed, ...state };
export const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Only transmit values that differ from this format's defaults to keep the QR readable.
export function encodeCarry(state) {
  const changes = Object.fromEntries(Object.entries(state).filter(([key, value]) => !equal(value, seed[key])));
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, changes }));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeCarry(token) {
  if (!/^[A-Za-z0-9_-]{1,8192}$/.test(token)) throw new Error('Invalid checkpoint link');
  const bytes = Uint8Array.from(atob(token.replaceAll('-', '+').replaceAll('_', '/')), ch => ch.charCodeAt(0));
  const packet = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (packet?.version !== 1 || !packet.changes || Array.isArray(packet.changes) ||
      typeof packet.changes !== 'object') throw new Error('Invalid checkpoint');
  const state = { ...seed, ...packet.changes };
  if (!validState(state)) throw new Error('Invalid checkpoint state');
  return state;
}
export const viewKeys = ['step', 'selected', 'panel', 'scroll', 'textSelection'];
const context = new Set(viewKeys);
export const viewOf = state => Object.fromEntries(viewKeys.map(key => [key, state[key] ?? seed[key]]));

export function merge(base, local, remote) {
  const state = { ...remote };
  const conflicts = [];
  for (const key of Object.keys(seed)) {
    if (equal(local[key], base[key])) continue;
    if (context.has(key) || equal(remote[key], base[key]) || equal(remote[key], local[key])) {
      state[key] = local[key];
    } else {
      conflicts.push({ key, local: local[key], remote: remote[key], base: base[key] });
    }
  }
  return { state, conflicts };
}

export function validState(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).some(key => !Object.hasOwn(seed, key))) return false;
  const selection = value.textSelection;
  if (selection != null && (!['title', 'widget-label', 'adjustment'].includes(selection.field) ||
      !['forward', 'backward', 'none'].includes(selection.direction) ||
      !Number.isInteger(selection.start) || !Number.isInteger(selection.end) ||
      selection.start < 0 || selection.end < selection.start || selection.end > 120)) return false;
  const validText = field => typeof field === 'string' && field.length <= 120;
  return validText(value.title) && Object.keys(widgets).every(id => validText(value[id]) &&
    (value[draftKey(id)] === null || validText(value[draftKey(id)])) &&
    ranges.includes(value[rangeKey(id)]) &&
    (value[draftRangeKey(id)] === null || ranges.includes(value[draftRangeKey(id)]))) &&
    Array.isArray(value.order) && value.order.length === 3 && Object.keys(widgets).every(id => value.order.includes(id)) &&
    steps.includes(value.step) && typeof value.selected === 'string' && Object.hasOwn(widgets, value.selected) && typeof value.panel === 'boolean' &&
    Number.isInteger(value.scroll) && value.scroll >= 0 && value.scroll <= 100000 &&
    typeof value.adjustment === 'string' && /^-?\d{0,6}(\.\d{0,2})?$/.test(value.adjustment);
}
