// Parametric cross-section calculator
// All dimensions in mm, properties in mm units
// Ix in mm⁴, A in mm², c in mm

import { drawSection } from './section-diagram.js?v=15';

export const SECTION_TYPES = [
  { id: 'rect',         label: 'Rectangle' },
  { id: 'square',       label: 'Square' },
  { id: 'circle',       label: 'Circle' },
  { id: 'hollow_circle',label: 'Hollow Circle' },
  { id: 'hollow_rect',  label: 'Hollow Rectangle' },
  { id: 'isection',     label: 'I-Section' },
  { id: 'uchannel',     label: 'U-Channel' },
];

// Dimension definitions per section type
export const SECTION_DIMS = {
  rect:          [{ id: 'b', label: 'Width b',        def: 100 }, { id: 'h', label: 'Height h',       def: 200 }],
  square:        [{ id: 'a', label: 'Side a',          def: 100 }],
  circle:        [{ id: 'D', label: 'Diameter D',      def: 100 }],
  hollow_circle: [{ id: 'D', label: 'Outer diam. D',  def: 120 }, { id: 'd', label: 'Inner diam. d',  def: 100 }],
  hollow_rect:   [{ id: 'B', label: 'Width B',         def: 120 }, { id: 'H', label: 'Height H',       def: 200 }, { id: 't', label: 'Wall thick. t', def: 10 }],
  isection:      [{ id: 'h', label: 'Height h',        def: 200 }, { id: 'bf', label: 'Flange width bf',def: 100 }, { id: 'tf', label: 'Flange thick. tf',def: 10 }, { id: 'tw', label: 'Web thick. tw', def: 6 }],
  uchannel:      [{ id: 'B', label: 'Width B',          def: 100 }, { id: 'H', label: 'Height H',         def: 150 }, { id: 't',  label: 'Wall thick. t',  def: 8  }],
};

// Compute section properties from dimensions (all mm)
export function computeSection(type, dims) {
  const { PI } = Math;
  let Ix, A, c, Iy, name;

  switch (type) {
    case 'rect': {
      const { b, h } = dims;
      A  = b * h;
      Ix = b * h ** 3 / 12;
      Iy = h * b ** 3 / 12;
      c  = h / 2;
      name = `Rect ${b}×${h}`;
      break;
    }
    case 'square': {
      const { a } = dims;
      A  = a ** 2;
      Ix = a ** 4 / 12;
      Iy = Ix;
      c  = a / 2;
      name = `Square ${a}×${a}`;
      break;
    }
    case 'circle': {
      const { D } = dims;
      A  = PI * D ** 2 / 4;
      Ix = PI * D ** 4 / 64;
      Iy = Ix;
      c  = D / 2;
      name = `Circle ∅${D}`;
      break;
    }
    case 'hollow_circle': {
      const { D, d } = dims;
      if (d >= D) return null;
      A  = PI * (D ** 2 - d ** 2) / 4;
      Ix = PI * (D ** 4 - d ** 4) / 64;
      Iy = Ix;
      c  = D / 2;
      name = `HCircle ∅${D}/∅${d}`;
      break;
    }
    case 'hollow_rect': {
      const { B, H, t } = dims;
      if (2 * t >= B || 2 * t >= H) return null;
      A  = B * H - (B - 2*t) * (H - 2*t);
      Ix = (B * H**3 - (B - 2*t) * (H - 2*t)**3) / 12;
      Iy = (H * B**3 - (H - 2*t) * (B - 2*t)**3) / 12;
      c  = H / 2;
      name = `HRect ${B}×${H} t=${t}`;
      break;
    }
    case 'isection': {
      const { h, bf, tf, tw } = dims;
      const hw = h - 2 * tf; // web height
      if (hw <= 0 || tw >= bf) return null;
      A  = 2 * bf * tf + hw * tw;
      Ix = (bf * h**3 - (bf - tw) * hw**3) / 12;
      Iy = (2 * tf * bf**3 / 12) + (hw * tw**3 / 12);
      c  = h / 2;
      name = `I ${h}×${bf}/${tf}/${tw}`;
      break;
    }
    case 'uchannel': {
      // U-shape: closed bottom + two side walls, open top
      // Decomposed as: full-width bottom flange (B × t) + two webs (t × hw each)
      const { B, H, t } = dims;
      const hw = H - t;   // web height above bottom flange
      if (t >= H || 2 * t >= B || hw <= 0) return null;

      const A_flange = B * t;
      const A_webs   = 2 * t * hw;
      A = A_flange + A_webs;

      // Centroid from bottom
      const y_flange = t / 2;
      const y_webs   = t + hw / 2;
      const y_bar    = (A_flange * y_flange + A_webs * y_webs) / A;

      // Ix about bottom, then parallel-axis to centroid
      const Ix_bot = (B * t ** 3 / 12 + A_flange * y_flange ** 2)
                   + 2 * (t * hw ** 3 / 12 + t * hw * y_webs ** 2);
      Ix = Ix_bot - A * y_bar ** 2;

      // Iy about centroidal vertical axis (symmetric about mid-width)
      const xc_web = B / 2 - t / 2;   // distance of each web centroid from mid-width
      Iy = t * B ** 3 / 12            // flange
         + 2 * (hw * t ** 3 / 12 + hw * t * xc_web ** 2);  // webs

      // Extreme fiber: bottom at y_bar, top at (H - y_bar)
      // Centroid sits closer to the bottom so top is usually critical
      c  = Math.max(y_bar, H - y_bar);
      name = `U ${B}×${H} t=${t}`;
      break;
    }
    default:
      return null;
  }

  const Sx = Ix / c;
  const Zx = computePlasticModulus(type, dims, c);

  return { name, type, dims: { ...dims }, Ix, Iy, Sx, Zx, A, c, d: c * 2 };
}

function computePlasticModulus(type, dims, c) {
  // Zx = first moment of area of half section × 2
  // For simple shapes only; approximate for complex
  const { PI } = Math;
  switch (type) {
    case 'rect':   return dims.b * dims.h**2 / 4;
    case 'square': return dims.a**3 / 4;
    case 'circle': return dims.D**3 / 6;
    case 'hollow_circle': {
      const { D, d } = dims;
      return (D**3 - d**3) / 6;
    }
    case 'hollow_rect': {
      const { B, H, t } = dims;
      return (B*H**2/4) - ((B-2*t)*(H-2*t)**2/4);
    }
    case 'isection': {
      const { h, bf, tf, tw } = dims;
      const hw = h - 2*tf;
      return bf*tf*(h-tf) + tw*hw**2/4;
    }
    case 'uchannel': {
      const { B, H, t } = dims;
      const hw = H - t;
      const A_total = B * t + 2 * t * hw;
      const A_half  = A_total / 2;

      // Plastic neutral axis y_pna from bottom
      const y_pna = A_half <= B * t
        ? A_half / B                          // PNA in bottom flange
        : t + (A_half - B * t) / (2 * t);    // PNA in web

      // Q_bottom: first moment of area below PNA about PNA
      const Q_bottom = y_pna <= t
        ? B * y_pna ** 2 / 2
        : B * t * (y_pna - t / 2) + t * (y_pna - t) ** 2;

      // Q_top: first moment of area above PNA about PNA
      const Q_top = y_pna <= t
        ? B * (t - y_pna) ** 2 / 2 + 2 * t * hw * ((t - y_pna) + hw / 2)
        : t * (H - y_pna) ** 2;

      return Q_top + Q_bottom;
    }
    default: return 0;
  }
}

// ---- UI ----
let currentType = 'rect';
let currentDims = {};
let currentRotation = 0; // 0, 1, 2, 3 = 0°, 90°, 180°, 270°
let onSelectCallback = null;

// Sections where rotation changes structural properties (non-doubly-symmetric)
const ROTATABLE_TYPES = new Set(['rect', 'hollow_rect', 'isection', 'uchannel']);

// Apply 90°/270° rotation: swap strong↔weak axis properties
function applyRotation(type, dims, rotation, props) {
  if (!props || !ROTATABLE_TYPES.has(type)) return props;
  const rot = ((rotation % 4) + 4) % 4;
  if (rot === 0 || rot === 2) return props; // same bending axis

  // 90° or 270°: bending about weak axis — swap Ix ↔ Iy
  const { Ix, Iy, Sx, Zx } = props;
  if (Iy == null || Iy === 0) return props;

  // New extreme-fiber distance after rotation
  let newC;
  switch (type) {
    case 'rect':        newC = dims.b / 2;  break;
    case 'hollow_rect': newC = dims.B / 2;  break;
    case 'isection':    newC = dims.bf / 2; break;
    case 'uchannel':    newC = dims.B / 2;  break;  // symmetric when lying on side
    default:            newC = props.c;     break;
  }

  const newIx = Iy;
  const newIy = Ix;
  const newSx = newIx / newC;
  // Approximate Zx using the same shape factor as the original orientation
  const shapeFactor = Sx > 0 ? (Zx / Sx) : 1.12;
  const newZx = newSx * shapeFactor;

  return {
    ...props,
    Ix: newIx, Iy: newIy,
    Sx: newSx, Zx: newZx,
    c: newC,
    name: props.name + ' ↺',
  };
}

export function initSections(onSelect) {
  onSelectCallback = onSelect;

  const typeRow = document.getElementById('section-type-row');
  const dimsDiv = document.getElementById('section-dims');
  const propsDiv = document.getElementById('section-props');

  // Render type buttons
  typeRow.innerHTML = SECTION_TYPES.map(t =>
    `<button class="btn-section-type${t.id === currentType ? ' active' : ''}" data-type="${t.id}">${t.label}</button>`
  ).join('');

  // Set default dims
  for (const t of SECTION_TYPES) {
    const defs = {};
    for (const d of SECTION_DIMS[t.id]) defs[d.id] = d.def;
    if (t.id === currentType) currentDims = { ...defs };
  }

  typeRow.addEventListener('click', e => {
    const btn = e.target.closest('.btn-section-type');
    if (!btn) return;
    currentType = btn.dataset.type;
    currentRotation = 0; // reset rotation on type change
    typeRow.querySelectorAll('.btn-section-type').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    // Reset dims to defaults
    currentDims = {};
    for (const d of SECTION_DIMS[currentType]) currentDims[d.id] = d.def;
    renderDimInputs(dimsDiv, propsDiv);
    emitSection(propsDiv);
  });

  // Inject rotate button into viewer header once
  const viewerHeader = document.querySelector('.section-viewer-header');
  if (viewerHeader && !document.getElementById('btn-rotate-section')) {
    const rotBtn = document.createElement('button');
    rotBtn.id = 'btn-rotate-section';
    rotBtn.className = 'btn-rotate-section';
    rotBtn.title = 'Rotate section 90°';
    rotBtn.textContent = '↻ 0°';
    viewerHeader.appendChild(rotBtn);
    rotBtn.addEventListener('click', () => {
      currentRotation = (currentRotation + 1) % 4;
      rotBtn.textContent = `↻ ${currentRotation * 90}°`;
      emitSection(propsDiv);
    });
  }

  renderDimInputs(dimsDiv, propsDiv);
  emitSection(propsDiv);
}

function renderDimInputs(dimsDiv, propsDiv) {
  const defs = SECTION_DIMS[currentType];
  dimsDiv.innerHTML = defs.map(d => `
    <div class="dim-row">
      <label>${d.label}</label>
      <div class="dim-input-row">
        <input type="number" class="dim-input" data-dim="${d.id}" value="${currentDims[d.id] ?? d.def}" min="1" step="1">
        <span class="dim-unit">mm</span>
      </div>
    </div>
  `).join('');

  dimsDiv.querySelectorAll('.dim-input').forEach(inp => {
    inp.addEventListener('input', () => {
      currentDims[inp.dataset.dim] = parseFloat(inp.value) || 0;
      emitSection(propsDiv);
    });
  });
}

function emitSection(propsDiv) {
  const sec = computeSection(currentType, currentDims);
  const rotatedSec = applyRotation(currentType, currentDims, currentRotation, sec);
  renderProps(propsDiv, rotatedSec);
  updateSectionViewer(currentType, currentDims, rotatedSec);
  if (rotatedSec && onSelectCallback) onSelectCallback(rotatedSec);
}

function updateSectionViewer(type, dims, props) {
  const viewer = document.getElementById('section-viewer');
  if (!viewer) return;
  viewer.innerHTML = '';

  // Show/hide rotate button
  const rotBtn = document.getElementById('btn-rotate-section');
  if (rotBtn) {
    rotBtn.style.display = ROTATABLE_TYPES.has(type) ? 'inline-block' : 'none';
    rotBtn.textContent = `↻ ${currentRotation * 90}°`;
  }

  if (!props) return;

  const showStress = document.getElementById('section-stress-toggle')?.checked || false;

  const svg = drawSection(type, dims, props, {
    width: viewer.clientWidth || 200,
    height: 160,
    showStress,
    rotation: currentRotation * 90,  // pass degrees to the viewer
  });
  viewer.appendChild(svg);
}

function renderProps(el, sec) {
  if (!sec) {
    el.innerHTML = '<div style="color:var(--red);font-size:11px">Invalid dimensions</div>';
    return;
  }
  const fmt = (v, d = 1) => v.toLocaleString('en-US', { maximumFractionDigits: d });
  el.innerHTML = `<table>
    <tr><td>A</td><td>${fmt(sec.A)} mm²</td></tr>
    <tr><td>I<sub>x</sub></td><td>${fmt(sec.Ix, 0)} mm⁴</td></tr>
    <tr><td>S<sub>x</sub></td><td>${fmt(sec.Sx, 0)} mm³</td></tr>
    <tr><td>Z<sub>x</sub></td><td>${fmt(sec.Zx, 0)} mm³</td></tr>
    <tr><td>c</td><td>${fmt(sec.c)} mm</td></tr>
  </table>`;
}

export function getCurrentSection() {
  return computeSection(currentType, currentDims);
}

// Programmatically restore section UI from a saved type + dims
export function restoreSection(type, dims) {
  if (!type || !dims) return;
  currentType = type;
  currentDims = { ...dims };
  currentRotation = 0;

  const typeRow = document.getElementById('section-type-row');
  if (typeRow) {
    typeRow.querySelectorAll('.btn-section-type').forEach(b => {
      b.classList.toggle('active', b.dataset.type === type);
    });
  }
  const dimsDiv  = document.getElementById('section-dims');
  const propsDiv = document.getElementById('section-props');
  if (dimsDiv && propsDiv) {
    renderDimInputs(dimsDiv, propsDiv);
    emitSection(propsDiv);
  }
}
