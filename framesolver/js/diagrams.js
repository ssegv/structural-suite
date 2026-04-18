// diagrams.js — SFD, BMD, and Axial Force diagram renderer
// Renders a modal with per-beam structural diagrams after solving.
// Units internally: N, N·mm — displayed as kN, kN·m
// Uses SVG only, no external dependencies.

const SVG_NS = 'http://www.w3.org/2000/svg';
const MODAL_ID = 'diagrams-modal';
const N_SAMPLES = 200;

// ─── CSS injected once into the modal ────────────────────────────────────────
const MODAL_CSS = `
#diagrams-modal {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(10, 12, 20, 0.82);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  font-family: system-ui, -apple-system, sans-serif;
  color: #e2e8f0;
}
#diagrams-modal .dm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px 12px;
  background: #1a1f2e;
  border-bottom: 1px solid #2d3555;
  flex-shrink: 0;
}
#diagrams-modal .dm-header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: #a5b4fc;
}
#diagrams-modal .dm-close-btn {
  background: #2d3555;
  border: none;
  color: #e2e8f0;
  font-size: 18px;
  line-height: 1;
  width: 32px;
  height: 32px;
  border-radius: 6px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
}
#diagrams-modal .dm-close-btn:hover { background: #3d4680; }
#diagrams-modal .dm-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px 24px;
}
#diagrams-modal .dm-beam-card {
  background: #181d2c;
  border: 1px solid #252d44;
  border-radius: 10px;
  margin-bottom: 16px;
  padding: 14px 16px 16px;
}
#diagrams-modal .dm-beam-title {
  font-size: 13px;
  font-weight: 600;
  color: #94a3b8;
  margin: 0 0 12px 0;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
#diagrams-modal .dm-beam-title .dm-beam-label {
  color: #c7d2fe;
  font-size: 14px;
}
#diagrams-modal .dm-beam-title .dm-axial-tag {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 12px;
  font-weight: 600;
}
#diagrams-modal .dm-axial-tension    { background: #1a3a2a; color: #4ade80; border: 1px solid #166534; }
#diagrams-modal .dm-axial-compression{ background: #3a1a1a; color: #f87171; border: 1px solid #991b1b; }
#diagrams-modal .dm-axial-zero       { background: #1e293b; color: #94a3b8; border: 1px solid #334155; }
#diagrams-modal .dm-charts-row {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
#diagrams-modal .dm-chart-wrap {
  flex: 1;
  min-width: 240px;
}
#diagrams-modal .dm-chart-label {
  font-size: 11px;
  color: #64748b;
  margin-bottom: 5px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-weight: 600;
}
#diagrams-modal .dm-chart-svg {
  display: block;
  width: 100%;
  height: auto;
  background: #0f1420;
  border: 1px solid #1e2640;
  border-radius: 6px;
}
#diagrams-modal .dm-empty {
  color: #475569;
  font-size: 13px;
  padding: 20px 0;
  text-align: center;
}
`;

// ─── Geometry helpers ─────────────────────────────────────────────────────────
function beamLength(beam, nodes) {
  const ni = nodes.find(n => n.id === beam.startNodeId);
  const nj = nodes.find(n => n.id === beam.endNodeId);
  if (!ni || !nj) return 0;
  return Math.hypot(nj.x - ni.x, nj.y - ni.y);
}

function beamAngle(beam, nodes) {
  const ni = nodes.find(n => n.id === beam.startNodeId);
  const nj = nodes.find(n => n.id === beam.endNodeId);
  if (!ni || !nj) return 0;
  return Math.atan2(nj.y - ni.y, nj.x - ni.x);
}

// ─── Diagram computation ──────────────────────────────────────────────────────
// Returns {x, V, M} arrays sampled at N_SAMPLES+1 positions along the beam.
// x in mm, V in N, M in N·mm.
function computeDiagram(beam, nodes, mr) {
  const L = beamLength(beam, nodes);
  if (L < 1e-9) return null;

  const angle = beamAngle(beam, nodes);
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  // Collect loads
  const udls    = [];
  const points  = [];
  const moments = [];
  for (const ld of (beam.loads || [])) {
    if (ld.type === 'udl') {
      const w  = ld.w  || 0;
      const x1 = ld.x1 != null ? ld.x1 : 0;
      const x2 = ld.x2 != null ? ld.x2 : L;
      udls.push({ w, x1, x2 });
    } else if (ld.type === 'point') {
      const Fx = ld.Fx || 0;
      const Fy = ld.Fy || 0;
      const xp = (ld.pos != null ? ld.pos : 0.5) * L;
      points.push({ Fx, Fy, xp });
    } else if (ld.type === 'moment') {
      const M  = ld.M  || 0;
      const xp = (ld.pos != null ? ld.pos : 0.5) * L;
      moments.push({ M, xp });
    }
  }

  // Vi and Mi come from the solver (internal forces at x=0 in LOCAL frame)
  // Sign convention from solver.js:
  //   Vi = fl[1] (local transverse shear at i-end, positive = upward in local frame)
  //   Mi = fl[2] (local moment at i-end)
  // For our diagram, V(0) = -Vi (equilibrium: reaction on section = -end-force)
  const Vi0 = -(mr.Vi);
  const Mi0 = -(mr.Mi);

  const xs = [];
  const Vs = [];
  const Ms = [];

  for (let k = 0; k <= N_SAMPLES; k++) {
    const x = (k / N_SAMPLES) * L;

    // ── Shear V(x) ───────────────────────────────────────────────────────────
    let V = Vi0;

    for (const { w, x1, x2 } of udls) {
      // Local transverse component: global gravity (0, -w) → local transverse = -w*c
      const q = -w * c;
      V += q * (Math.min(x, x2) - Math.min(x, x1));
      // equivalent to: q * max(0, min(x,x2) - max(0,x1)) when x1>=0
    }

    for (const { Fx, Fy, xp } of points) {
      if (x > xp + 1e-9) {
        // Local transverse component of point load
        V += (-Fx * s + Fy * c);
      }
    }

    // ── Moment M(x) ──────────────────────────────────────────────────────────
    let M = Mi0 + Vi0 * x;

    for (const { w, x1, x2 } of udls) {
      const q = -w * c;
      if (x <= x1) {
        // no contribution
      } else if (x <= x2) {
        M += q * (x - x1) * (x - x1) / 2;
      } else {
        M += q * (x2 - x1) * (x - (x1 + x2) / 2);
      }
    }

    for (const { Fx, Fy, xp } of points) {
      if (x > xp + 1e-9) {
        M += (-Fx * s + Fy * c) * (x - xp);
      }
    }

    for (const { M: Mval, xp } of moments) {
      if (x > xp + 1e-9) {
        M += Mval;
      }
    }

    xs.push(x);
    Vs.push(V);
    Ms.push(M);
  }

  return { xs, Vs, Ms, L };
}

// ─── SVG chart drawing ────────────────────────────────────────────────────────
// Draws a filled area chart into an existing <svg> element.
// data: [{x, v}] normalised domain-space values
// Returns the svg element (already populated).
function drawChart(svgEl, data, colorPos, colorNeg, unitLabel, scaleFactor) {
  const W = 300;
  const H = 120;
  const PAD = { top: 16, bottom: 16, left: 8, right: 8 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  // Clear previous content
  while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);

  if (!data || data.length < 2) {
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('x', W / 2); t.setAttribute('y', H / 2);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('fill', '#475569'); t.setAttribute('font-size', '11');
    t.textContent = 'No data';
    svgEl.appendChild(t);
    return svgEl;
  }

  const vals = data.map(d => d.v);
  const xs   = data.map(d => d.x);
  const vmin = Math.min(...vals, 0);
  const vmax = Math.max(...vals, 0);
  const vrange = vmax - vmin;

  // Map value to SVG y (top = max, bottom = min)
  const toY = v => {
    if (vrange < 1e-12) return PAD.top + innerH / 2;
    return PAD.top + innerH * (1 - (v - vmin) / vrange);
  };

  const xmin = xs[0];
  const xmax = xs[xs.length - 1];
  const xrange = xmax - xmin;
  const toX = x => PAD.left + (xrange < 1e-9 ? innerW / 2 : (x - xmin) / xrange * innerW);

  const zeroY = toY(0);

  // Build polygon points for positive region and negative region
  // We'll do a single filled polygon per sign segment
  function buildPolyPath(positive) {
    let d = '';
    let inSeg = false;
    let startX = 0;
    let prevX = 0, prevY = 0;

    for (let i = 0; i < data.length; i++) {
      const px = toX(data[i].x);
      const py = toY(data[i].v);
      const isOnSide = positive ? data[i].v >= 0 : data[i].v <= 0;

      if (!inSeg) {
        if (isOnSide || Math.abs(data[i].v) < 1e-12) {
          // find actual crossing from previous point
          if (i > 0) {
            // interpolate zero crossing
            const v0 = data[i-1].v, v1 = data[i].v;
            if (v0 * v1 < 0) {
              const t = v0 / (v0 - v1);
              const cx = toX(data[i-1].x + t * (data[i].x - data[i-1].x));
              startX = cx;
              d += `M ${cx} ${zeroY} L ${px} ${py} `;
              inSeg = true;
            } else {
              startX = px;
              d += `M ${px} ${zeroY} L ${px} ${py} `;
              inSeg = true;
            }
          } else {
            startX = px;
            d += `M ${px} ${zeroY} L ${px} ${py} `;
            inSeg = true;
          }
        }
      } else {
        const v0 = data[i-1].v, v1 = data[i].v;
        const crossesZero = v0 * v1 < 0;
        if (crossesZero) {
          // draw up to crossing, close, then maybe start new seg
          const t = v0 / (v0 - v1);
          const cx = toX(data[i-1].x + t * (data[i].x - data[i-1].x));
          d += `L ${cx} ${zeroY} Z `;
          inSeg = false;
          // start new segment if this point is on the right side
          if (positive ? v1 >= 0 : v1 <= 0) {
            startX = cx;
            d += `M ${cx} ${zeroY} L ${px} ${py} `;
            inSeg = true;
          }
        } else {
          d += `L ${px} ${py} `;
        }
        prevX = px; prevY = py;
      }
    }
    if (inSeg) d += `L ${toX(data[data.length-1].x)} ${zeroY} Z`;
    return d;
  }

  // Positive filled area
  const pathPos = document.createElementNS(SVG_NS, 'path');
  pathPos.setAttribute('d', buildPolyPath(true));
  pathPos.setAttribute('fill', colorPos);
  pathPos.setAttribute('fill-opacity', '0.55');
  pathPos.setAttribute('stroke', colorPos);
  pathPos.setAttribute('stroke-width', '1.2');
  svgEl.appendChild(pathPos);

  // Negative filled area
  const pathNeg = document.createElementNS(SVG_NS, 'path');
  pathNeg.setAttribute('d', buildPolyPath(false));
  pathNeg.setAttribute('fill', colorNeg);
  pathNeg.setAttribute('fill-opacity', '0.55');
  pathNeg.setAttribute('stroke', colorNeg);
  pathNeg.setAttribute('stroke-width', '1.2');
  svgEl.appendChild(pathNeg);

  // Draw outline polyline on top
  const pts = data.map(d => `${toX(d.x)},${toY(d.v)}`).join(' ');
  const outline = document.createElementNS(SVG_NS, 'polyline');
  outline.setAttribute('points', pts);
  outline.setAttribute('fill', 'none');
  outline.setAttribute('stroke', '#c7d2fe');
  outline.setAttribute('stroke-width', '1.5');
  svgEl.appendChild(outline);

  // Zero line
  const zline = document.createElementNS(SVG_NS, 'line');
  zline.setAttribute('x1', PAD.left); zline.setAttribute('x2', PAD.left + innerW);
  zline.setAttribute('y1', zeroY);   zline.setAttribute('y2', zeroY);
  zline.setAttribute('stroke', '#334155'); zline.setAttribute('stroke-width', '1');
  zline.setAttribute('stroke-dasharray', '4 3');
  svgEl.appendChild(zline);

  // ── Value labels ────────────────────────────────────────────────────────────
  function fmtVal(v) {
    const scaled = v * scaleFactor;
    const abs = Math.abs(scaled);
    if (abs >= 100)  return scaled.toFixed(1);
    if (abs >= 10)   return scaled.toFixed(2);
    if (abs >= 0.1)  return scaled.toFixed(3);
    if (abs < 1e-6)  return '0';
    return scaled.toFixed(4);
  }

  function addLabel(x, v, anchor, offsetY, color) {
    if (Math.abs(v) < 1e-6 && Math.abs(vrange) > 1e-6) return; // skip near-zero unless all zero
    const t = document.createElementNS(SVG_NS, 'text');
    const svgX = toX(x);
    const svgY = toY(v) + offsetY;
    t.setAttribute('x', Math.max(PAD.left + 2, Math.min(W - PAD.right - 2, svgX)));
    t.setAttribute('y', Math.max(8, Math.min(H - 4, svgY)));
    t.setAttribute('text-anchor', anchor);
    t.setAttribute('fill', color || '#94a3b8');
    t.setAttribute('font-size', '9');
    t.setAttribute('font-family', 'monospace');
    t.textContent = fmtVal(v);
    svgEl.appendChild(t);
  }

  // Label at x=0 (left end)
  addLabel(xmin, vals[0],            'start', vals[0] >= 0 ? -4 : 10, '#94a3b8');
  // Label at x=L (right end)
  addLabel(xmax, vals[vals.length-1], 'end',   vals[vals.length-1] >= 0 ? -4 : 10, '#94a3b8');

  // Find and label global max and min
  let maxIdx = 0, minIdx = 0;
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] > vals[maxIdx]) maxIdx = i;
    if (vals[i] < vals[minIdx]) minIdx = i;
  }
  if (maxIdx !== 0 && maxIdx !== vals.length - 1 && Math.abs(vals[maxIdx]) > 1e-6) {
    addLabel(data[maxIdx].x, vals[maxIdx], 'middle', -5, '#a5f3fc');
  }
  if (minIdx !== 0 && minIdx !== vals.length - 1 && Math.abs(vals[minIdx]) > 1e-6) {
    addLabel(data[minIdx].x, vals[minIdx], 'middle', 11, '#fca5a5');
  }

  // Unit label (top-right corner)
  const unitTxt = document.createElementNS(SVG_NS, 'text');
  unitTxt.setAttribute('x', W - PAD.right - 2);
  unitTxt.setAttribute('y', PAD.top - 4);
  unitTxt.setAttribute('text-anchor', 'end');
  unitTxt.setAttribute('fill', '#475569');
  unitTxt.setAttribute('font-size', '9');
  unitTxt.textContent = unitLabel;
  svgEl.appendChild(unitTxt);

  return svgEl;
}

// ─── Build beam card ──────────────────────────────────────────────────────────
function buildBeamCard(beam, nodes, mr, beamIndex) {
  const L = beamLength(beam, nodes);
  const Lmm = Math.round(L);

  // Axial: N positive = tension (from solver: N = fl[0], axial at i-end)
  // Convention: positive N means tension
  const N_kN = mr.N / 1000;
  const absN  = Math.abs(N_kN);
  const axialText = absN < 0.01
    ? 'N ≈ 0 (negligible)'
    : N_kN > 0
      ? `N = ${N_kN.toFixed(2)} kN (tension)`
      : `N = ${Math.abs(N_kN).toFixed(2)} kN (compression)`;
  const axialClass = absN < 0.01 ? 'dm-axial-zero'
    : N_kN > 0 ? 'dm-axial-tension' : 'dm-axial-compression';

  const diagram = computeDiagram(beam, nodes, mr);

  const card = document.createElement('div');
  card.className = 'dm-beam-card';

  // Title row
  const title = document.createElement('div');
  title.className = 'dm-beam-title';
  title.innerHTML = `
    <span class="dm-beam-label">B${beamIndex + 1}</span>
    <span>L = ${Lmm.toLocaleString()} mm</span>
    <span class="dm-axial-tag ${axialClass}">${axialText}</span>
  `;
  card.appendChild(title);

  if (!diagram) {
    const empty = document.createElement('div');
    empty.className = 'dm-empty';
    empty.textContent = 'Cannot compute diagram (zero-length beam)';
    card.appendChild(empty);
    return card;
  }

  const { xs, Vs, Ms } = diagram;

  // Build data arrays for charts: convert to kN and kN·m for display
  const sfdData = xs.map((x, i) => ({ x, v: Vs[i] }));
  const bmdData = xs.map((x, i) => ({ x, v: Ms[i] }));

  // Charts row
  const row = document.createElement('div');
  row.className = 'dm-charts-row';

  // SFD chart
  const sfdWrap = document.createElement('div');
  sfdWrap.className = 'dm-chart-wrap';
  const sfdLabel = document.createElement('div');
  sfdLabel.className = 'dm-chart-label';
  sfdLabel.textContent = 'Shear Force Diagram (kN)';
  const sfdSvg = document.createElementNS(SVG_NS, 'svg');
  sfdSvg.classList.add('dm-chart-svg');
  drawChart(sfdSvg, sfdData, '#3b82f6', '#ef4444', 'kN', 1 / 1000);
  sfdWrap.appendChild(sfdLabel);
  sfdWrap.appendChild(sfdSvg);

  // BMD chart (convention: sagging positive displayed upward)
  const bmdWrap = document.createElement('div');
  bmdWrap.className = 'dm-chart-wrap';
  const bmdLabel = document.createElement('div');
  bmdLabel.className = 'dm-chart-label';
  bmdLabel.textContent = 'Bending Moment Diagram (kN·m)';
  const bmdSvg = document.createElementNS(SVG_NS, 'svg');
  bmdSvg.classList.add('dm-chart-svg');
  drawChart(bmdSvg, bmdData, '#22c55e', '#f97316', 'kN·m', 1 / 1e6);
  bmdWrap.appendChild(bmdLabel);
  bmdWrap.appendChild(bmdSvg);

  row.appendChild(sfdWrap);
  row.appendChild(bmdWrap);
  card.appendChild(row);
  return card;
}

// ─── Modal construction ───────────────────────────────────────────────────────
function getOrCreateModal() {
  let modal = document.getElementById(MODAL_ID);
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = MODAL_ID;

  // Inject CSS once
  const style = document.createElement('style');
  style.textContent = MODAL_CSS;
  modal.appendChild(style);

  // Header
  const header = document.createElement('div');
  header.className = 'dm-header';

  const h2 = document.createElement('h2');
  h2.textContent = 'Structural Diagrams';
  header.appendChild(h2);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'dm-close-btn';
  closeBtn.title = 'Close';
  closeBtn.innerHTML = '&#x2715;';
  closeBtn.addEventListener('click', closeDiagramsModal);
  header.appendChild(closeBtn);

  modal.appendChild(header);

  // Body (scrollable content area)
  const body = document.createElement('div');
  body.className = 'dm-body';
  body.id = 'diagrams-modal-body';
  modal.appendChild(body);

  // Close on backdrop click (outside the inner panel area — but since the
  // modal IS the overlay, we only close on Escape or the button)
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modal.style.display !== 'none') {
      closeDiagramsModal();
    }
  });

  document.body.appendChild(modal);
  return modal;
}

// ─── Stitch segments of one logical beam into a combined diagram ──────────────
function computeStitchedDiagram(segments, nodes, mrMap) {
  const combinedXs = [], combinedVs = [], combinedMs = [];
  let xOffset = 0;
  let totalL = 0;

  for (const seg of segments) {
    const mr = mrMap.get(seg.id);
    if (!mr) continue;
    const diag = computeDiagram(seg, nodes, mr);
    if (!diag) continue;
    for (let k = 0; k < diag.xs.length; k++) {
      // Skip duplicate junction point (first point of subsequent segments)
      if (k === 0 && combinedXs.length > 0) continue;
      combinedXs.push(diag.xs[k] + xOffset);
      combinedVs.push(diag.Vs[k]);
      combinedMs.push(diag.Ms[k]);
    }
    xOffset += diag.L;
    totalL  += diag.L;
  }
  return { xs: combinedXs, Vs: combinedVs, Ms: combinedMs, L: totalL };
}

// ─── Build a card for one LOGICAL beam (may have multiple physical segments) ──
function buildLogicalBeamCard(segments, nodes, mrMap, logicalIndex) {
  const totalL = segments.reduce((sum, seg) => sum + beamLength(seg, nodes), 0);
  const Lmm = Math.round(totalL);

  // Representative axial force from first segment
  const mr0 = mrMap.get(segments[0].id);
  const N_kN = mr0 ? mr0.N / 1000 : 0;
  const absN  = Math.abs(N_kN);
  const axialText = absN < 0.01
    ? 'N ≈ 0 (negligible)'
    : N_kN > 0
      ? `N = ${N_kN.toFixed(2)} kN (tension)`
      : `N = ${Math.abs(N_kN).toFixed(2)} kN (compression)`;
  const axialClass = absN < 0.01 ? 'dm-axial-zero'
    : N_kN > 0 ? 'dm-axial-tension' : 'dm-axial-compression';

  const diagram = computeStitchedDiagram(segments, nodes, mrMap);

  const card = document.createElement('div');
  card.className = 'dm-beam-card';

  const title = document.createElement('div');
  title.className = 'dm-beam-title';
  title.innerHTML = `
    <span class="dm-beam-label">B${logicalIndex + 1}</span>
    <span>L = ${Lmm.toLocaleString()} mm${segments.length > 1 ? ` (${segments.length} segments)` : ''}</span>
    <span class="dm-axial-tag ${axialClass}">${axialText}</span>
  `;
  card.appendChild(title);

  if (!diagram || !diagram.xs.length) {
    const empty = document.createElement('div');
    empty.className = 'dm-empty';
    empty.textContent = 'Cannot compute diagram';
    card.appendChild(empty);
    return card;
  }

  const { xs, Vs, Ms } = diagram;
  const sfdData = xs.map((x, i) => ({ x, v: Vs[i] }));
  const bmdData = xs.map((x, i) => ({ x, v: Ms[i] }));

  const row = document.createElement('div');
  row.className = 'dm-charts-row';

  const sfdWrap = document.createElement('div');
  sfdWrap.className = 'dm-chart-wrap';
  const sfdLabel = document.createElement('div');
  sfdLabel.className = 'dm-chart-label';
  sfdLabel.textContent = 'Shear Force Diagram (kN)';
  const sfdSvg = document.createElementNS(SVG_NS, 'svg');
  sfdSvg.classList.add('dm-chart-svg');
  drawChart(sfdSvg, sfdData, '#3b82f6', '#ef4444', 'kN', 1 / 1000);
  sfdWrap.appendChild(sfdLabel);
  sfdWrap.appendChild(sfdSvg);

  const bmdWrap = document.createElement('div');
  bmdWrap.className = 'dm-chart-wrap';
  const bmdLabel = document.createElement('div');
  bmdLabel.className = 'dm-chart-label';
  bmdLabel.textContent = 'Bending Moment Diagram (kN·m)';
  const bmdSvg = document.createElementNS(SVG_NS, 'svg');
  bmdSvg.classList.add('dm-chart-svg');
  drawChart(bmdSvg, bmdData, '#22c55e', '#f97316', 'kN·m', 1 / 1e6);
  bmdWrap.appendChild(bmdLabel);
  bmdWrap.appendChild(bmdSvg);

  row.appendChild(sfdWrap);
  row.appendChild(bmdWrap);
  card.appendChild(row);
  return card;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Renders structural diagrams into a container element.
 * Groups physical beams into logical beams and renders one stitched card per logical beam.
 *
 * @param {HTMLElement} container     - Target DOM element to render into
 * @param {Array}       beams         - State beams array (each has logicalId, loads[])
 * @param {Array}       nodes         - State nodes array
 * @param {Array}       memberResults - Solver output: [{id, N, Vi, Mi, Vj, Mj}, ...]
 */
export function renderDiagramsInline(container, beams, nodes, memberResults) {
  container.innerHTML = '';

  if (!beams || !beams.length || !memberResults || !memberResults.length) {
    container.innerHTML = '<div class="dm-empty">No results. Solve the structure first.</div>';
    return;
  }

  const mrMap = new Map(memberResults.map(mr => [mr.id, mr]));

  // Build logical groups in insertion order
  const groups = new Map();
  for (const b of beams) {
    const lid = b.logicalId || b.id;
    if (!groups.has(lid)) groups.set(lid, []);
    groups.get(lid).push(b);
  }

  let lIdx = 0;
  groups.forEach((segs) => {
    const card = buildLogicalBeamCard(segs, nodes, mrMap, lIdx++);
    container.appendChild(card);
  });
}

/**
 * Opens (or updates) the diagrams modal (legacy — kept for export report compatibility).
 */
export function openDiagramsModal(beams, nodes, memberResults) {
  const modal = getOrCreateModal();
  const body  = document.getElementById('diagrams-modal-body');
  body.innerHTML = '';
  renderDiagramsInline(body, beams, nodes, memberResults);
  modal.style.display = 'flex';
}

/**
 * Closes the diagrams modal if it is open.
 */
export function closeDiagramsModal() {
  const modal = document.getElementById(MODAL_ID);
  if (modal) modal.style.display = 'none';
}
