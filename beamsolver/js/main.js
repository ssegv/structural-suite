import { MATERIALS } from './materials.js?v=8';
import { getState, dispatch, subscribe, addSupport, addLoad, removeElement, moveElement, setResult,
         addScenario, duplicateScenario, switchScenario, deleteScenario, renameScenario } from './state.js?v=15';
import { solve } from './solver.js?v=16';
import { renderBeam, renderDiagram, addCrosshair, annotateZeroCrossings } from './diagram.js?v=17';
import { renderEquations } from './equations.js?v=16';
import { initSections, restoreSection } from './sections.js?v=16';
import { exportPDF, exportMultiPDF } from './report.js?v=16';
import { initTooltips } from './tooltip.js?v=15';
import { runChecks, renderChecksPanel } from './checks.js?v=16';
import { showExportDialog } from './export-dialog.js?v=15';

// Internal units: mm and N throughout.
// Stress: MPa = N/mm²

// ---- MATERIALS ----
function initMaterials() {
  const sel = document.getElementById('material-select');
  for (const m of MATERIALS) {
    const opt = document.createElement('option');
    opt.value = m.name; opt.textContent = m.name;
    sel.appendChild(opt);
  }
  sel.value = 'Steel S235';
  applyMaterial('Steel S235');

  sel.addEventListener('change', () => { applyMaterial(sel.value); applyAndSolve(); });
  document.getElementById('custom-E').addEventListener('input',  applyAndSolve);
  document.getElementById('custom-Fy').addEventListener('input', applyAndSolve);
}

function applyMaterial(name) {
  const m = MATERIALS.find(m => m.name === name) || MATERIALS[0];
  const customDiv = document.getElementById('custom-material');
  const propsDiv  = document.getElementById('material-props');

  if (name === 'Custom') {
    customDiv.style.display = '';
    const E  = parseFloat(document.getElementById('custom-E').value)  || 210000;
    const Fy = parseFloat(document.getElementById('custom-Fy').value) || 235;
    dispatch({ beam: { ...getState().beam, material: { ...m, E, Fy, name: 'Custom' } } });
    propsDiv.innerHTML = '';
  } else {
    customDiv.style.display = 'none';
    dispatch({ beam: { ...getState().beam, material: m } });
    propsDiv.innerHTML = `E = ${m.E.toLocaleString()} MPa &nbsp;·&nbsp; F<sub>y</sub> = ${m.Fy} MPa`;
  }
}

// ---- TOOLBAR ----
let currentMode = 'select';

function initToolbar() {
  document.getElementById('toolbar').addEventListener('click', e => {
    const btn = e.target.closest('.tool-btn');
    if (!btn) return;
    currentMode = btn.dataset.mode;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    updateParamPanel();
    dispatch({ ui: { ...getState().ui, mode: currentMode } });
  });
}

function updateParamPanel() {
  function sd(id, show) { const e = document.getElementById(id); if (e) e.style.display = show ? '' : 'none'; }
  sd('param-magnitude', currentMode === 'add-point');
  sd('param-dist',      currentMode === 'add-udl' || currentMode === 'add-triangular');
  sd('param-w2-row',    currentMode === 'add-triangular');
  sd('param-weight',    currentMode === 'add-weight');
  sd('param-angled',    currentMode === 'add-angled');
  sd('param-moment',    currentMode === 'add-moment');
  sd('param-support',   currentMode === 'add-pin' || currentMode === 'add-roller' || currentMode === 'add-fixed');
}

// ---- ADD BUTTONS (numeric input path) ----
function initAddButtons() {
  document.getElementById('btn-add-point').addEventListener('click', () => {
    const x = parseFloat(document.getElementById('input-point-x').value);
    if (isNaN(x)) return;
    placePointLoad(x);
    applyAndSolve();
  });

  document.getElementById('btn-add-dist').addEventListener('click', () => {
    const L  = getState().beam.length;
    const x1 = parseFloat(document.getElementById('input-dist-x1').value) || 0;
    const x2Val = document.getElementById('input-dist-x2').value;
    const x2 = x2Val === '' ? L : parseFloat(x2Val) || L;
    placeDistLoad(x1, x2);
    applyAndSolve();
  });

  document.getElementById('btn-add-weight').addEventListener('click', () => {
    const L   = getState().beam.length;
    const kg  = parseFloat(document.getElementById('input-weight-F').value) || 0;
    const x1  = parseFloat(document.getElementById('input-weight-x1').value) || 0;
    const x2v = document.getElementById('input-weight-x2').value;
    const x2  = x2v === '' ? L : (parseFloat(x2v) || L);
    // Default CoM to midpoint if not specified
    const xcmRaw = document.getElementById('input-weight-xcm').value;
    const xcm = xcmRaw === '' ? (x1 + x2) / 2 : (parseFloat(xcmRaw) || (x1 + x2) / 2);
    placeWeightLoad(kg, xcm, x1, x2);
    applyAndSolve();
  });

  // Live distribution preview
  ['input-weight-F', 'input-weight-x1', 'input-weight-x2', 'input-weight-xcm'].forEach(id => {
    document.getElementById(id).addEventListener('input', updateWeightPreview);
  });
  function updateWeightPreview() {
    const L    = getState().beam.length;
    const kg   = parseFloat(document.getElementById('input-weight-F').value) || 0;
    const x1   = parseFloat(document.getElementById('input-weight-x1').value) || 0;
    const x2v  = document.getElementById('input-weight-x2').value;
    const x2   = x2v === '' ? L : (parseFloat(x2v) || L);
    const xcmv = document.getElementById('input-weight-xcm').value;
    const xcm  = xcmv === '' ? (x1 + x2) / 2 : (parseFloat(xcmv) || (x1 + x2) / 2);
    const span = x2 - x1;
    const prev = document.getElementById('weight-preview');
    if (span > 0 && kg > 0) {
      const F_N   = kg * 9.81;
      const wpeak = 2 * F_N / span;
      // True peak location: centroid of triangle = (x1+x_peak+x2)/3 = xcm → x_peak = 3xcm-x1-x2
      const x_peak = Math.max(x1, Math.min(x2, 3 * xcm - x1 - x2));
      const leftSpan  = x_peak - x1;
      const rightSpan = x2 - x_peak;
      const xPeakOk = x_peak > x1 && x_peak < x2;
      prev.innerHTML =
        `<strong>${kg} kg = ${F_N.toFixed(1)} N</strong><br>` +
        `w<sub>peak</sub> = <strong>${wpeak.toFixed(3)} N/mm</strong>` +
        (xPeakOk
          ? ` at x = ${(x_peak/1000).toFixed(3)} m`
          : ` <span style="color:var(--red)">⚠ CoM must be in middle third of span</span>`) +
        `<br><span style="color:var(--text3)">` +
        `0 → ${wpeak.toFixed(2)} over ${(leftSpan/1000).toFixed(3)} m &nbsp;|&nbsp; ` +
        `${wpeak.toFixed(2)} → 0 over ${(rightSpan/1000).toFixed(3)} m</span>`;
    } else {
      prev.innerHTML = '';
    }
  }

  document.getElementById('btn-add-angled-submit')?.addEventListener('click', () => {
    const x = parseFloat(document.getElementById('input-angled-x').value);
    if (isNaN(x)) return;
    placeAngledLoad(x);
    applyAndSolve();
  });

  // Live Fx/Fy preview for angled load
  ['input-angled-mag', 'input-angled-angle'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', updateAngledPreview);
  });
  function updateAngledPreview() {
    const mag   = parseFloat(document.getElementById('input-angled-mag').value)   || 0;
    const angle = parseFloat(document.getElementById('input-angled-angle').value) || 0;
    const prev  = document.getElementById('angled-preview');
    const rad   = angle * Math.PI / 180;
    const Fx    = mag * Math.cos(rad);
    const Fy    = mag * Math.sin(rad);
    const fmt2  = v => (Math.abs(v) < 1 ? v.toFixed(1) : (v / 1000).toFixed(2) + ' kN');
    prev.innerHTML = mag > 0
      ? `Fx = <strong>${fmt2(Fx)}</strong> &nbsp;|&nbsp; Fy = <strong>${fmt2(Fy)}</strong>`
      : '';
  }
  updateAngledPreview();

  document.getElementById('btn-add-moment').addEventListener('click', () => {
    const x = parseFloat(document.getElementById('input-moment-x').value);
    if (isNaN(x)) return;
    placeMoment(x);
    applyAndSolve();
  });

  document.getElementById('btn-add-support').addEventListener('click', () => {
    const x = parseFloat(document.getElementById('input-support-x').value) || 0;
    const type = currentMode === 'add-pin' ? 'pin' : currentMode === 'add-roller' ? 'roller' : 'fixed';
    addSupport(type, x);
    applyAndSolve();
  });
}

function placePointLoad(x) {
  const dir = parseFloat(document.querySelector('input[name="dir"]:checked').value);
  const mag = (parseFloat(document.getElementById('input-magnitude').value) || 0) * dir;
  addLoad({ type: 'point', x, magnitude: mag });
}

function placeDistLoad(x1, x2) {
  const wdir = parseFloat(document.querySelector('input[name="wdir"]:checked').value);
  const w  = (parseFloat(document.getElementById('input-w').value)  || 0) * wdir;
  const w2 = (parseFloat(document.getElementById('input-w2').value) || 0) * wdir;
  if (currentMode === 'add-udl') {
    addLoad({ type: 'udl', x1, x2, w });
  } else {
    addLoad({ type: 'triangular', x1, x2, w1: w, w2 });
  }
}

function placeWeightLoad(kg, x_cm, x1, x2) {
  const dir  = parseFloat(document.querySelector('input[name="weightdir"]:checked').value);
  const F_N  = kg * 9.81 * dir;  // convert kg → N, apply direction
  addLoad({ type: 'tent', x1, x2, x_cm, F: F_N });
}

function placeAngledLoad(x) {
  const mag   = parseFloat(document.getElementById('input-angled-mag').value)   || 0;
  const angle = parseFloat(document.getElementById('input-angled-angle').value) || -90;
  addLoad({ type: 'angled', x, magnitude: mag, angle });
}

function placeMoment(x) {
  const dir = parseFloat(document.querySelector('input[name="mdir"]:checked').value);
  const mag = (parseFloat(document.getElementById('input-moment').value) || 0) * dir;
  addLoad({ type: 'moment', x, magnitude: mag });
}

// ---- BEAM CLICK (graphical path) ----
function onBeamClick(beamX) {
  const mode = currentMode;
  if (mode === 'select' || mode === 'delete') return;

  if (mode === 'add-pin')    { addSupport('pin', beamX); }
  else if (mode === 'add-roller') { addSupport('roller', beamX); }
  else if (mode === 'add-fixed')  { addSupport('fixed', beamX); }
  else if (mode === 'add-point') {
    // Pre-fill the x field
    document.getElementById('input-point-x').value = Math.round(beamX);
    placePointLoad(beamX);
  } else if (mode === 'add-udl' || mode === 'add-triangular') {
    const L = getState().beam.length;
    const half = L * 0.25;
    const x1 = Math.max(0, beamX - half);
    const x2 = Math.min(L, beamX + half);
    document.getElementById('input-dist-x1').value = Math.round(x1);
    document.getElementById('input-dist-x2').value = Math.round(x2);
    placeDistLoad(x1, x2);
  } else if (mode === 'add-weight') {
    const L = getState().beam.length;
    const half = L * 0.25;
    const x1 = Math.max(0, beamX - half);
    const x2 = Math.min(L, beamX + half);
    document.getElementById('input-weight-xcm').value = Math.round(beamX);
    document.getElementById('input-weight-x1').value  = Math.round(x1);
    document.getElementById('input-weight-x2').value  = Math.round(x2);
    const kg = parseFloat(document.getElementById('input-weight-F').value) || 100;
    placeWeightLoad(kg, beamX, x1, x2);
  } else if (mode === 'add-angled') {
    document.getElementById('input-angled-x').value = Math.round(beamX);
    placeAngledLoad(beamX);
  } else if (mode === 'add-moment') {
    document.getElementById('input-moment-x').value = Math.round(beamX);
    placeMoment(beamX);
  }

  applyAndSolve();
}

// ---- DRAG ----
function onDragStart(id, e) {
  const state = getState();
  if (currentMode === 'delete') { removeElement(id); applyAndSolve(); return; }
  if (currentMode !== 'select') return;

  dispatch({ ui: { ...state.ui, selectedId: id } });

  const svgEl = document.getElementById('beam-svg');
  const L = state.beam.length;

  const toBeamX = clientX => {
    const rect = svgEl.getBoundingClientRect();
    const svgW = svgEl.clientWidth;
    return Math.max(0, Math.min(L, (clientX - rect.left - 48) / (svgW - 96) * L));
  };

  const onMove = mv => { moveElement(id, toBeamX(mv.clientX)); applyAndSolve(); };
  const onUp   = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  e.preventDefault();
}

// ---- ELEMENTS LIST with inline editing ----
function renderElementsList(state) {
  const el = document.getElementById('elements-list');
  el.innerHTML = '';

  const items = [
    ...state.supports.map(s => ({
      id: s.id, obj: s, kind: 'support',
      label: s.type === 'roller' && s.angle ? `Roller ↻${s.angle}°` : s.type.charAt(0).toUpperCase() + s.type.slice(1),
      pos: `${(s.x / 1000).toFixed(3)} m`,
      color: s.type === 'pin' ? 'var(--pin-color)' : s.type === 'roller' ? 'var(--roller-color)' : 'var(--fixed-color)',
    })),
    ...state.loads.map(ld => {
      if (ld.type === 'point')
        return { id: ld.id, obj: ld, kind: 'point', label: `Point ${ld.magnitude < 0 ? '↓' : '↑'} ${(Math.abs(ld.magnitude)/1000).toFixed(2)} kN`, pos: `${(ld.x/1000).toFixed(3)} m`, color: 'var(--load-color)' };
      if (ld.type === 'udl')
        return { id: ld.id, obj: ld, kind: 'udl', label: `UDL ${Math.abs(ld.w).toFixed(2)} N/mm`, pos: `${(ld.x1/1000).toFixed(2)}–${(ld.x2/1000).toFixed(2)} m`, color: 'var(--udl-color)' };
      if (ld.type === 'triangular')
        return { id: ld.id, obj: ld, kind: 'triangular', label: `Tri ${Math.abs(ld.w1).toFixed(2)}–${Math.abs(ld.w2).toFixed(2)} N/mm`, pos: `${(ld.x1/1000).toFixed(2)}–${(ld.x2/1000).toFixed(2)} m`, color: 'var(--udl-color)' };
      if (ld.type === 'tent')
        return { id: ld.id, obj: ld, kind: 'tent', label: `Weight ${(Math.abs(ld.F)/9.81).toFixed(1)} kg @ x̄=${(ld.x_cm/1000).toFixed(3)}m`, pos: `${(ld.x1/1000).toFixed(2)}–${(ld.x2/1000).toFixed(2)} m`, color: 'var(--udl-color)' };
      if (ld.type === 'moment')
        return { id: ld.id, obj: ld, kind: 'moment', label: `Moment ${(Math.abs(ld.magnitude)/1e6).toFixed(2)} kN·m`, pos: `${(ld.x/1000).toFixed(3)} m`, color: 'var(--moment-color)' };
      if (ld.type === 'angled') {
        const Fy = ld.magnitude * Math.sin(ld.angle * Math.PI / 180);
        const dirStr = Fy < -0.001 ? '↓' : Fy > 0.001 ? '↑' : '→';
        return { id: ld.id, obj: ld, kind: 'angled',
          label: `Angled ${(Math.abs(ld.magnitude)/1000).toFixed(2)} kN ∠${ld.angle}° ${dirStr}`,
          pos: `${(ld.x/1000).toFixed(3)} m`, color: '#ff7eb3' };
      }
      return null;
    }).filter(Boolean),
  ];

  for (const item of items) {
    const div = document.createElement('div');
    div.className = 'element-item' + (item.id === state.ui.selectedId ? ' selected' : '');

    div.innerHTML = `
      <div class="elem-header">
        <span class="elem-label" style="color:${item.color}">${item.label}</span>
        <span class="elem-pos">${item.pos}</span>
        <button class="elem-delete" title="Delete">✕</button>
      </div>
      <div class="element-edit" id="edit-${item.id}">
        ${buildEditFields(item)}
      </div>`;

    div.querySelector('.elem-delete').addEventListener('click', e => {
      e.stopPropagation(); removeElement(item.id); applyAndSolve();
    });

    div.querySelector('.elem-header').addEventListener('click', () => {
      const isSelected = state.ui.selectedId === item.id;
      dispatch({ ui: { ...getState().ui, selectedId: isSelected ? null : item.id } });
      // Toggle edit panel
      const editEl = document.getElementById(`edit-${item.id}`);
      if (editEl) editEl.classList.toggle('open', !isSelected);
    });

    // Wire edit inputs
    wireEditFields(div, item);

    el.appendChild(div);

    // Re-open edit panel if this item was selected
    if (item.id === state.ui.selectedId) {
      const editEl = document.getElementById(`edit-${item.id}`);
      if (editEl) editEl.classList.add('open');
    }
  }
}

function buildEditFields(item) {
  const { obj, kind } = item;
  if (kind === 'support') {
    const rotRow = obj.type === 'roller'
      ? `<div class="edit-field"><label>Orientation</label><button class="ef-rotate-btn btn-ghost" style="font-size:11px;padding:3px 10px">↻ ${obj.angle || 0}°</button></div>`
      : '';
    return `<div class="edit-field"><label>x (mm)</label><input class="ef" data-field="x" type="number" value="${Math.round(obj.x)}" step="10"></div>${rotRow}`;
  }
  if (kind === 'point') {
    return `
      <div class="edit-field"><label>x (mm)</label><input class="ef" data-field="x" type="number" value="${Math.round(obj.x)}" step="10"></div>
      <div class="edit-field"><label>Force (N, − = down)</label><input class="ef" data-field="magnitude" type="number" value="${obj.magnitude}" step="100"></div>`;
  }
  if (kind === 'udl') {
    return `
      <div class="edit-field"><label>x₁ (mm)</label><input class="ef" data-field="x1" type="number" value="${Math.round(obj.x1)}" step="10"></div>
      <div class="edit-field"><label>x₂ (mm)</label><input class="ef" data-field="x2" type="number" value="${Math.round(obj.x2)}" step="10"></div>
      <div class="edit-field"><label>w (N/mm, − = down)</label><input class="ef" data-field="w" type="number" value="${obj.w}" step="0.1"></div>`;
  }
  if (kind === 'triangular') {
    return `
      <div class="edit-field"><label>x₁ (mm)</label><input class="ef" data-field="x1" type="number" value="${Math.round(obj.x1)}" step="10"></div>
      <div class="edit-field"><label>x₂ (mm)</label><input class="ef" data-field="x2" type="number" value="${Math.round(obj.x2)}" step="10"></div>
      <div class="edit-field"><label>w₁ (N/mm)</label><input class="ef" data-field="w1" type="number" value="${obj.w1}" step="0.1"></div>
      <div class="edit-field"><label>w₂ (N/mm)</label><input class="ef" data-field="w2" type="number" value="${obj.w2}" step="0.1"></div>`;
  }
  if (kind === 'tent') {
    return `
      <div class="edit-field"><label>x₁ (mm)</label><input class="ef" data-field="x1" type="number" value="${Math.round(obj.x1)}" step="10"></div>
      <div class="edit-field"><label>x₂ (mm)</label><input class="ef" data-field="x2" type="number" value="${Math.round(obj.x2)}" step="10"></div>
      <div class="edit-field"><label>CoM x̄ (mm)</label><input class="ef" data-field="x_cm" type="number" value="${Math.round(obj.x_cm)}" step="10"></div>
      <div class="edit-field"><label>Weight (kg, − = down)</label><input class="ef" data-field="F" data-scale="9.81" type="number" value="${parseFloat((obj.F / 9.81).toFixed(2))}" step="1"></div>`;
  }
  if (kind === 'moment') {
    return `
      <div class="edit-field"><label>x (mm)</label><input class="ef" data-field="x" type="number" value="${Math.round(obj.x)}" step="10"></div>
      <div class="edit-field"><label>Moment (N·mm, + = CCW)</label><input class="ef" data-field="magnitude" type="number" value="${obj.magnitude}" step="1000"></div>`;
  }
  if (kind === 'angled') {
    return `
      <div class="edit-field"><label>x (mm)</label><input class="ef" data-field="x" type="number" value="${Math.round(obj.x)}" step="10"></div>
      <div class="edit-field"><label>Magnitude (N, ≥ 0)</label><input class="ef" data-field="magnitude" type="number" value="${obj.magnitude}" step="100" min="0"></div>
      <div class="edit-field"><label>Angle θ (° from +x)</label><input class="ef" data-field="angle" type="number" value="${obj.angle}" step="5" min="-180" max="180"></div>`;
  }
  return '';
}

function wireEditFields(div, item) {
  div.querySelectorAll('.ef').forEach(inp => {
    inp.addEventListener('change', () => {
      const field = inp.dataset.field;
      let val = parseFloat(inp.value);
      if (isNaN(val)) return;
      if (inp.dataset.scale) val *= parseFloat(inp.dataset.scale); // e.g. kg→N
      // Update the object directly via state
      const state = getState();
      const sup = state.supports.find(s => s.id === item.id);
      if (sup) { sup[field] = val; }
      else {
        const ld = state.loads.find(l => l.id === item.id);
        if (ld) ld[field] = val;
      }
      applyAndSolve();
    });
    inp.addEventListener('click', e => e.stopPropagation());
  });
  // Roller rotate button
  div.querySelectorAll('.ef-rotate-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const st = getState();
      const sup = st.supports.find(s => s.id === item.id);
      if (sup) {
        sup.angle = (((sup.angle || 0) + 90) % 360);
        btn.textContent = `↻ ${sup.angle}°`;
        applyAndSolve();
      }
    });
  });
}

// ---- RESULTS ----
function renderResults(result) {
  const el = document.getElementById('results-table');
  const gauge = document.getElementById('fs-gauge');
  if (!result) { el.innerHTML = '<div class="hint">No results yet</div>'; gauge.innerHTML = ''; return; }

  const { maxima, factorOfSafety, reactions } = result;
  const Vkn  = (maxima.shear.value / 1000).toFixed(3);
  const Mknm = (Math.abs(maxima.moment.value) / 1e6).toFixed(3);
  const sig  = maxima.stress.value.toFixed(2);
  const def  = maxima.deflection.value.toFixed(3);
  const FS   = factorOfSafety;
  const fsClass = FS >= 2 ? 'val-ok' : FS >= 1.5 ? 'val-warn' : 'val-crit';

  const reactHtml = reactions.map((r, i) => {
    const lbl = i === 0 ? 'RA' : i === 1 ? 'RB' : `R${i+1}`;
    let s = `<tr><td>${lbl}</td><td>${(r.Fy / 1000).toFixed(3)} kN</td></tr>`;
    if (r.Fx && Math.abs(r.Fx) > 0.001) s += `<tr><td>H${lbl.slice(1)}</td><td>${(r.Fx / 1000).toFixed(3)} kN ↔</td></tr>`;
    if (r.Mz) s += `<tr><td>M${lbl.slice(1)}</td><td>${(r.Mz / 1e6).toFixed(3)} kN·m</td></tr>`;
    return s;
  }).join('');

  el.innerHTML = `<table>
    <tr><td>V<sub>max</sub></td><td>${Vkn} kN</td></tr>
    <tr><td>M<sub>max</sub></td><td>${Mknm} kN·m</td></tr>
    <tr><td>σ<sub>max</sub></td><td>${sig} MPa</td></tr>
    <tr><td>δ<sub>max</sub></td><td>${def} mm</td></tr>
    <tr><td>F.S.</td><td class="${fsClass}">${isFinite(FS) ? FS.toFixed(2) : '∞'}</td></tr>
  </table>
  <div class="reactions-table"><table>${reactHtml}</table></div>`;

  const pct = Math.min(100, (Math.min(FS, 4) / 4) * 100);
  const barColor = FS >= 2 ? '#3ecf8e' : FS >= 1.5 ? '#ffb347' : '#f25f5c';
  gauge.innerHTML = `<div class="fs-gauge-bar" style="width:${pct}%;background:${barColor}"></div>`;
}

// ---- SCENARIO BAR ----
function renderScenarioBar(state) {
  const tabs = document.getElementById('sc-tabs');
  if (!tabs) return;

  tabs.innerHTML = state.scenarios.map(sc => {
    const active = sc.id === state.activeScenarioId;
    return `
      <div class="sc-tab${active ? ' active' : ''}" data-sc-id="${sc.id}" title="Double-click to rename">
        <span class="sc-name" data-sc-name="${sc.id}">${escHtml(sc.name)}</span>
        <button class="sc-close" data-sc-del="${sc.id}" title="Close">×</button>
      </div>`;
  }).join('');

  // Click to switch
  tabs.querySelectorAll('.sc-tab').forEach(tab => {
    tab.addEventListener('mousedown', e => {
      if (e.target.closest('.sc-close') || e.target.closest('.sc-name[contenteditable="true"]')) return;
      switchScenario(tab.dataset.scId);
      syncDOMFromScenario();
      applyAndSolve();
    });
  });

  // Close buttons
  tabs.querySelectorAll('.sc-close').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      deleteScenario(btn.dataset.scDel);
      syncDOMFromScenario();
      applyAndSolve();
    });
  });

  // Double-click to rename
  tabs.querySelectorAll('.sc-name').forEach(nameEl => {
    nameEl.addEventListener('dblclick', e => {
      e.stopPropagation();
      nameEl.contentEditable = 'true';
      nameEl.focus();
      // Select all text
      const range = document.createRange();
      range.selectNodeContents(nameEl);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    nameEl.addEventListener('blur', () => {
      nameEl.contentEditable = 'false';
      renameScenario(nameEl.dataset.scName, nameEl.textContent);
    });
    nameEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); nameEl.blur(); }
      if (e.key === 'Escape') { nameEl.contentEditable = 'false'; }
    });
    // Don't let typing inside the name trigger mouse events on the tab
    nameEl.addEventListener('mousedown', e => { if (nameEl.contentEditable === 'true') e.stopPropagation(); });
  });
}

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Sync DOM inputs (beam length, material, section) from state after scenario switch
function syncDOMFromScenario() {
  const s = getState();

  // Beam length
  const lenInp = document.getElementById('beam-length');
  if (lenInp) lenInp.value = s.beam.length;

  // Material dropdown
  if (s.beam.material) {
    const sel = document.getElementById('material-select');
    if (sel) {
      const opt = [...sel.options].find(o => o.text === s.beam.material.name || o.value === s.beam.material.name);
      if (opt) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event('change')); // triggers material props display
      }
    }
  }

  // Section UI
  if (s.beam.section && s.beam.section.type && s.beam.section.dims) {
    restoreSection(s.beam.section.type, s.beam.section.dims);
  }
}

// ---- FULL RENDER ----
function renderAll(state) {
  renderBeam(state, document.getElementById('beam-svg'), onBeamClick, onDragStart);
  renderElementsList(state);

  // A solved result has no error and has diagrams
  const solved = state.result && !state.result.error && state.result.diagrams;

  renderResults(solved ? state.result : null);
  renderEquations(state, solved ? state.result : null);

  // Sanity checks
  const checksResult = runChecks(state, solved ? state.result : null);
  const checksPanel = document.getElementById('checks-panel');
  if (checksPanel) checksPanel.innerHTML = renderChecksPanel(checksResult);

  const noMsg = document.getElementById('no-result-msg');
  if (solved) {
    const { shear, moment, deflection, x } = state.result.diagrams;
    const L = state.beam.length;
    const shearKN   = shear.map(v => v / 1000);
    const momentKNm = moment.map(v => v / 1e6);
    const sfdEl  = document.getElementById('sfd-svg');
    const bmdEl  = document.getElementById('bmd-svg');
    const deflEl = document.getElementById('defl-svg');
    renderDiagram(sfdEl,  x, shearKN,   'rgba(79,142,247,0.5)',  'rgba(242,95,92,0.5)',   'kN',    L);
    renderDiagram(bmdEl,  x, momentKNm, 'rgba(62,207,142,0.5)',  'rgba(249,90,78,0.5)',   'kN·m',  L);
    renderDiagram(deflEl, x, deflection,'rgba(124,92,252,0.5)',  'rgba(124,92,252,0.35)', 'mm',    L);
    // Annotate zero crossings on SFD/BMD
    annotateZeroCrossings(sfdEl, bmdEl, x, shearKN, momentKNm, L);
    noMsg.style.display = 'none';
  } else {
    ['sfd-svg','bmd-svg','defl-svg'].forEach(id => { document.getElementById(id).innerHTML = ''; });
    // Only show the "add supports" hint when there's no error message already shown
    const hasError = state.result && state.result.error;
    noMsg.style.display = (!hasError && (!state.beam.section || state.supports.length === 0)) ? 'block' : 'none';
  }
}

// ---- SOLVE ----
function applyAndSolve() {
  const s = getState();
  const result = solve(s);
  // result is always an object now; null only if truly not ready yet
  setResult(result || null);
  renderBanner(result);
}

function renderBanner(result) {
  const banner = document.getElementById('solver-banner');
  if (!result) {
    banner.style.display = 'none';
    return;
  }

  // Error state
  if (result.error) {
    banner.className = 'solver-banner error';
    banner.style.display = 'flex';
    banner.innerHTML = `
      <span class="banner-icon">✕</span>
      <div class="banner-body">
        <div class="banner-message">${result.error.message}</div>
        ${result.error.suggestion ? `<div class="banner-suggestion">${result.error.suggestion}</div>` : ''}
      </div>`;
    return;
  }

  // Warning state
  if (result.warnings && result.warnings.length > 0) {
    banner.className = 'solver-banner warning';
    banner.style.display = 'flex';
    const warningHtml = result.warnings.map(w => `
      <div class="banner-message">⚠ ${w.message}</div>
      ${w.suggestion ? `<div class="banner-suggestion">${w.suggestion}</div>` : ''}`
    ).join('');
    banner.innerHTML = `<span class="banner-icon">⚠</span><div class="banner-body">${warningHtml}</div>`;
    return;
  }

  // All good — hide banner
  banner.style.display = 'none';
}

// ---- BEAM LENGTH ----
function initBeamLength() {
  const inp = document.getElementById('beam-length');
  // Sync state from HTML default value immediately
  const L0 = parseFloat(inp.value) || 5000;
  dispatch({ beam: { ...getState().beam, length: L0 } });

  inp.addEventListener('change', () => {
    const L = parseFloat(inp.value) || 5000;
    dispatch({ beam: { ...getState().beam, length: L } });
    applyAndSolve();
  });
}

// ---- RESET / EXAMPLE ----
function resetApp() {
  dispatch({ supports: [], loads: [], result: null, ui: { ...getState().ui, mode: 'select', selectedId: null } });
}

function loadExample() {
  resetApp();
  const L = 5000; // mm
  dispatch({ beam: { ...getState().beam, length: L } });
  document.getElementById('beam-length').value = L;
  addSupport('pin', 0);
  addSupport('roller', L);
  addLoad({ type: 'point', x: L / 2, magnitude: -20000 });   // 20 kN at midspan
  addLoad({ type: 'udl', x1: 0, x2: L, w: -5 });             // 5 N/mm = 5 kN/m UDL
  applyAndSolve();
}

// ---- CROSSHAIR ----
function initCrosshair() {
  addCrosshair(
    ['sfd-svg','bmd-svg','defl-svg'].map(id => document.getElementById(id)),
    getState().beam.length
  );
}

// ---- BOOT ----
async function boot() {
  initTooltips();
  initMaterials();
  initToolbar();
  updateParamPanel();
  initBeamLength();
  initAddButtons();

  await initSections(sec => {
    dispatch({ beam: { ...getState().beam, section: sec } });
    applyAndSolve();
  });

  subscribe(state => {
    try {
      renderScenarioBar(state);
      renderAll(state);
      renderBanner(state.result);
    } catch(e) {
      console.error('[RENDER ERROR]', e.message, e.stack);
    }
  });

  document.getElementById('btn-add-scenario').addEventListener('click', () => {
    addScenario(true); // inherit current beam/material/section, blank loads
    syncDOMFromScenario();
    applyAndSolve();
  });

  document.getElementById('btn-dup-scenario').addEventListener('click', () => {
    duplicateScenario();
    syncDOMFromScenario();
    applyAndSolve();
  });

  document.getElementById('btn-export-pdf').addEventListener('click', () => {
    const st = getState();
    const scenarios = st.scenarios.map(sc => ({
      ...sc,
      _solved: sc.id === st.activeScenarioId ? !!st.result : !!sc._result
    }));
    showExportDialog(scenarios, (selectedIds) => {
      exportMultiPDF(selectedIds, st.scenarios, st);
    });
  });
  document.getElementById('btn-reset').addEventListener('click',   () => { resetApp(); applyAndSolve(); });
  document.getElementById('btn-example').addEventListener('click', loadExample);

  // Legend toggle
  document.getElementById('btn-legend').addEventListener('click', () => {
    const content = document.getElementById('legend-content');
    const arrow = document.getElementById('legend-arrow');
    const open = content.style.display !== 'none';
    content.style.display = open ? 'none' : 'grid';
    arrow.textContent = open ? '▼' : '▲';
  });

  // Sanity checks collapse
  document.getElementById('checks-h3').addEventListener('click', () => {
    const panel = document.getElementById('checks-panel');
    const arrow = document.getElementById('checks-arrow');
    const collapsed = panel.style.display === 'none';
    panel.style.display = collapsed ? '' : 'none';
    arrow.textContent = collapsed ? '▼' : '▶';
  });

  // Section stress toggle — re-render viewer on change
  const stressToggle = document.getElementById('section-stress-toggle');
  if (stressToggle) {
    stressToggle.addEventListener('change', () => {
      // Trigger re-emit of current section
      const dimsDiv  = document.getElementById('section-dims');
      const propsDiv = document.getElementById('section-props');
      if (dimsDiv) dimsDiv.querySelectorAll('.dim-input').forEach(inp => inp.dispatchEvent(new Event('input')));
    });
  }

  // Add tooltips to toolbar buttons
  const tooltips = {
    'btn-add-pin': 'Add Pin Support — restrains horizontal and vertical movement',
    'btn-add-roller': 'Add Roller Support — restrains vertical movement only',
    'btn-add-fixed': 'Add Fixed Support — restrains all movement and rotation',
    'btn-add-point': 'Add Point Load — concentrated force at a position',
    'btn-add-udl': 'Add UDL — uniform distributed load over a span',
    'btn-add-triangular': 'Add Triangular Load — linearly varying distributed load',
    'btn-add-weight': 'Add Weight Load — triangular distribution with known total mass and centre of mass',
    'btn-add-moment': 'Add Applied Moment — concentrated moment at a position',
    'btn-export-pdf': 'Export PDF Report — print analysis results',
  };
  Object.entries(tooltips).forEach(([id, tip]) => {
    const el = document.getElementById(id);
    if (el) el.setAttribute('data-tooltip', tip);
  });

  applyAndSolve();
  setTimeout(initCrosshair, 300);
  window.addEventListener('resize', () => renderAll(getState()));
}

boot();
