// Central state — observer pattern, no external dependencies

function _blankBeam() {
  return { length: 5000, section: null, material: null };
}

function _deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

const state = {
  // Multi-scenario
  scenarios: [{ id: 'sc-1', name: 'Analysis 1' }],
  activeScenarioId: 'sc-1',

  beam: _blankBeam(),
  supports: [],       // [{ id, type: 'pin'|'roller'|'fixed', x }]
  loads: [],          // [{ id, type: 'point'|'udl'|'triangular'|'moment'|'tent', ... }]
  result: null,       // output from solver
  ui: {
    mode: 'select',
    selectedId: null,
    dragging: null,
    tooltip: { visible: false, x: 0, y: 0, text: '' },
    cursorBeamX: null,
  },
};

let _nextId = 1;
let _nextScenarioId = 2;
export function nextId() { return `e${_nextId++}`; }

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  listeners.forEach(fn => fn(state));
}

export function getState() { return state; }

export function dispatch(patch) {
  // Deep partial merge for nested objects
  for (const key of Object.keys(patch)) {
    if (patch[key] !== null && typeof patch[key] === 'object' && !Array.isArray(patch[key])
        && state[key] !== null && typeof state[key] === 'object' && !Array.isArray(state[key])) {
      Object.assign(state[key], patch[key]);
    } else {
      state[key] = patch[key];
    }
  }
  notify();
}

export function addSupport(type, x) {
  const id = nextId();
  state.supports.push({ id, type, x });
  notify();
  return id;
}

export function addLoad(load) {
  const id = nextId();
  state.loads.push({ id, ...load });
  notify();
  return id;
}

export function removeElement(id) {
  state.supports = state.supports.filter(s => s.id !== id);
  state.loads = state.loads.filter(l => l.id !== id);
  if (state.ui.selectedId === id) state.ui.selectedId = null;
  notify();
}

export function moveElement(id, newX) {
  const L = state.beam.length;
  newX = Math.max(0, Math.min(L, newX));
  const s = state.supports.find(s => s.id === id);
  if (s) { s.x = newX; notify(); return; }
  const l = state.loads.find(l => l.id === id);
  if (l) {
    if (l.type === 'point' || l.type === 'moment' || l.type === 'angled') {
      l.x = newX;
    } else if (l.type === 'udl' || l.type === 'triangular') {
      const w = l.x2 - l.x1;
      l.x1 = Math.max(0, Math.min(L - w, newX));
      l.x2 = l.x1 + w;
    } else if (l.type === 'tent') {
      const span = l.x2 - l.x1;
      const cmOffset = l.x_cm - l.x1; // CoM offset from start
      l.x1  = Math.max(0, Math.min(L - span, newX));
      l.x2  = l.x1 + span;
      l.x_cm = Math.max(l.x1, Math.min(l.x2, l.x1 + cmOffset));
    }
    notify();
  }
}

export function setResult(result) {
  state.result = result;
  notify();
}

// ---- SCENARIO MANAGEMENT ----

function _saveActiveSnapshot() {
  const sc = state.scenarios.find(s => s.id === state.activeScenarioId);
  if (sc) {
    sc.beam     = _deepClone(state.beam);
    sc.supports = _deepClone(state.supports);
    sc.loads    = _deepClone(state.loads);
  }
}

function _loadSnapshot(sc) {
  state.beam     = sc.beam     ? _deepClone(sc.beam)     : _blankBeam();
  state.supports = sc.supports ? _deepClone(sc.supports) : [];
  state.loads    = sc.loads    ? _deepClone(sc.loads)    : [];
  state.result   = null;
  state.ui.selectedId = null;
}

export function addScenario(inheritCurrent = false) {
  _saveActiveSnapshot();
  const id   = `sc-${_nextScenarioId++}`;
  const name = `Analysis ${state.scenarios.length + 1}`;
  const sc   = { id, name };
  if (inheritCurrent) {
    // Copy beam config, blank loads/supports
    sc.beam     = _deepClone(state.beam);
    sc.supports = [];
    sc.loads    = [];
  }
  state.scenarios.push(sc);
  state.activeScenarioId = id;
  _loadSnapshot(sc);
  notify();
}

export function duplicateScenario() {
  _saveActiveSnapshot();
  const current = state.scenarios.find(s => s.id === state.activeScenarioId);
  const id = `sc-${_nextScenarioId++}`;
  let baseName = current.name.replace(/ \(copy ?[\d]*\)$/, '');
  const copies = state.scenarios.filter(s => s.name.startsWith(`${baseName} (copy`)).length;
  const copyLabel = copies === 0 ? 'copy' : `copy ${copies + 1}`;
  const copy = {
    id,
    name: `${baseName} (${copyLabel})`,
    beam:     _deepClone(current.beam     || state.beam),
    supports: _deepClone(current.supports || state.supports),
    loads:    _deepClone(current.loads    || state.loads),
  };
  const idx = state.scenarios.indexOf(current);
  state.scenarios.splice(idx + 1, 0, copy);
  state.activeScenarioId = id;
  _loadSnapshot(copy);
  notify();
}

export function switchScenario(id) {
  if (id === state.activeScenarioId) return;
  _saveActiveSnapshot();
  const sc = state.scenarios.find(s => s.id === id);
  if (!sc) return;
  state.activeScenarioId = id;
  _loadSnapshot(sc);
  notify();
}

export function deleteScenario(id) {
  if (state.scenarios.length <= 1) return;
  const idx = state.scenarios.findIndex(s => s.id === id);
  if (idx === -1) return;
  const wasActive = state.activeScenarioId === id;
  state.scenarios.splice(idx, 1);
  if (wasActive) {
    const next = state.scenarios[Math.min(idx, state.scenarios.length - 1)];
    state.activeScenarioId = next.id;
    _loadSnapshot(next);
  }
  notify();
}

export function renameScenario(id, name) {
  const sc = state.scenarios.find(s => s.id === id);
  if (sc && name.trim()) { sc.name = name.trim(); notify(); }
}
