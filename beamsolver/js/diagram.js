// SVG diagram rendering — beam canvas + SFD + BMD + deflection

const PAD_X = 48;   // horizontal padding in SVG pixels
const BEAM_Y = 90;  // y of beam center in beam SVG
const BEAM_H = 12;  // beam visual thickness
const ARROW_LEN = 50; // base arrow length for loads
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function fmt(v, dec = 2) {
  if (Math.abs(v) < 0.001) return '0';
  return v.toFixed(dec);
}

// Adaptive precision: show enough digits for 2 significant figures
function sigFmt(val) {
  if (val === 0 || Math.abs(val) < 1e-12) return '0';
  const abs = Math.abs(val);
  if (abs >= 10)   return val.toFixed(2);
  if (abs >= 1)    return val.toFixed(3);
  if (abs >= 0.1)  return val.toFixed(4);
  if (abs >= 0.01) return val.toFixed(5);
  return val.toExponential(2);
}

// Convert beam coordinate (inches) to SVG pixel x
function makeScaleX(L, svgW) {
  return x => PAD_X + (x / L) * (svgW - 2 * PAD_X);
}

// ---- BEAM CANVAS ----

export function renderBeam(state, svgEl, onBeamClick, onDragStart) {
  const { beam, supports, loads, result, ui } = state;
  const L = beam.length;
  const svgW = svgEl.clientWidth || 600;
  const svgH = 180;
  svgEl.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
  svgEl.innerHTML = '';

  const sx = makeScaleX(L, svgW);
  const beamLeft  = sx(0);
  const beamRight = sx(L);

  // --- Ground hatching
  const defs = el('defs');
  const pat = el('pattern', { id: 'hatch', width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  const line = el('line', { x1: '0', y1: '0', x2: '0', y2: '6', stroke: '#3a3f5a', 'stroke-width': '1.5' });
  pat.appendChild(line);
  defs.appendChild(pat);
  svgEl.appendChild(defs);

  // --- Beam rectangle
  const beamRect = el('rect', {
    x: beamLeft, y: BEAM_Y - BEAM_H / 2,
    width: beamRight - beamLeft, height: BEAM_H,
    rx: '3',
    fill: '#2a3050', stroke: '#c8d0e8', 'stroke-width': '1.5'
  });
  svgEl.appendChild(beamRect);

  // --- Dimension line
  const dimY = BEAM_Y + BEAM_H / 2 + 22;
  const dimG = el('g');
  dimG.appendChild(el('line', { x1: beamLeft, y1: dimY, x2: beamRight, y2: dimY, stroke: '#3a4060', 'stroke-width': '0.75' }));
  dimG.appendChild(el('line', { x1: beamLeft, y1: dimY - 4, x2: beamLeft, y2: dimY + 4, stroke: '#3a4060', 'stroke-width': '0.75' }));
  dimG.appendChild(el('line', { x1: beamRight, y1: dimY - 4, x2: beamRight, y2: dimY + 4, stroke: '#3a4060', 'stroke-width': '0.75' }));
  const lengthLabel = L >= 1000 ? `${(L / 1000).toFixed(3)} m` : `${L} mm`;
  const dimText = el('text', { x: (beamLeft + beamRight) / 2, y: dimY - 5, fill: '#555d82', 'font-size': '10', 'text-anchor': 'middle' });
  dimText.textContent = `L = ${lengthLabel}`;
  dimG.appendChild(dimText);
  svgEl.appendChild(dimG);

  // --- X-axis tick marks every L/5
  const tickCount = 5;
  for (let i = 0; i <= tickCount; i++) {
    const xi = (L / tickCount) * i;
    const px = sx(xi);
    svgEl.appendChild(el('line', { x1: px, y1: BEAM_Y + BEAM_H / 2 + 1, x2: px, y2: BEAM_Y + BEAM_H / 2 + 7, stroke: '#3a4060', 'stroke-width': '0.75' }));
    const lbl = el('text', { x: px, y: BEAM_Y + BEAM_H / 2 + 16, fill: '#555d82', 'font-size': '9', 'text-anchor': 'middle' });
    // Display in m if L >= 1000 mm, otherwise mm
    lbl.textContent = L >= 1000 ? `${fmt(xi / 1000, 2)}m` : `${fmt(xi, 0)}mm`;
    svgEl.appendChild(lbl);
  }

  // --- Distributed loads (drawn first, behind point loads)
  for (const ld of loads) {
    if (ld.type === 'udl' || ld.type === 'triangular') drawDistLoad(svgEl, ld, sx, L, ld.id === ui.selectedId);
    if (ld.type === 'tent') drawTentLoad(svgEl, ld, sx, ld.id === ui.selectedId, onDragStart);
  }

  // --- Point loads, angled loads & moments
  for (const ld of loads) {
    if (ld.type === 'point') drawPointLoad(svgEl, ld, sx, ld.id === ui.selectedId, onDragStart);
    if (ld.type === 'angled') drawAngledLoad(svgEl, ld, sx, ld.id === ui.selectedId, onDragStart);
    if (ld.type === 'moment') drawMomentLoad(svgEl, ld, sx, ld.id === ui.selectedId, onDragStart);
  }

  // --- Reactions (if solved)
  if (result && result.reactions) {
    for (const r of result.reactions) {
      drawReaction(svgEl, r, sx, L);
    }
  }

  // --- Supports
  for (const s of supports) {
    drawSupport(svgEl, s, sx, s.id === ui.selectedId, onDragStart);
  }

  // --- Clickable overlay
  const overlay = el('rect', {
    x: beamLeft - 10, y: 0,
    width: (beamRight - beamLeft) + 20, height: svgH,
    fill: 'transparent',
    style: 'cursor:crosshair'
  });
  overlay.addEventListener('click', e => {
    const svgRect = svgEl.getBoundingClientRect();
    const px = e.clientX - svgRect.left;
    const beamX = Math.max(0, Math.min(L, (px - PAD_X) / (svgW - 2 * PAD_X) * L));
    onBeamClick(beamX, e);
  });
  svgEl.appendChild(overlay);

  // --- Cursor line
  if (ui.cursorBeamX !== null) {
    const cx = sx(ui.cursorBeamX);
    svgEl.appendChild(el('line', {
      x1: cx, y1: 0, x2: cx, y2: svgH,
      stroke: '#555d82', 'stroke-width': '0.75', 'stroke-dasharray': '3,3',
      'pointer-events': 'none'
    }));
  }
}

function drawSupport(svgEl, s, sx, selected, onDragStart) {
  const px = sx(s.x);
  const g = el('g', { style: 'cursor:grab' });
  if (selected) g.setAttribute('filter', 'drop-shadow(0 0 4px #4f8ef7)');
  const angleStr = s.type === 'roller' && s.angle ? ` (${s.angle}°)` : '';
  const typeNames = { pin: 'Pin — restrains Fx, Fy', roller: 'Roller — restrains Fy only', fixed: 'Fixed — restrains Fx, Fy, Mz' };
  g.setAttribute('data-tooltip', `${typeNames[s.type]}${angleStr} at x = ${s.x} mm`);

  if (s.type === 'pin') {
    const size = 14;
    const pts = `${px},${BEAM_Y + BEAM_H / 2} ${px - size},${BEAM_Y + BEAM_H / 2 + size * 1.4} ${px + size},${BEAM_Y + BEAM_H / 2 + size * 1.4}`;
    g.appendChild(el('polygon', { points: pts, fill: 'none', stroke: '#4f8ef7', 'stroke-width': '2' }));
    g.appendChild(el('circle', { cx: px, cy: BEAM_Y + BEAM_H / 2, r: '3', fill: '#4f8ef7' }));
    g.appendChild(el('line', { x1: px - size - 4, y1: BEAM_Y + BEAM_H / 2 + size * 1.4 + 4, x2: px + size + 4, y2: BEAM_Y + BEAM_H / 2 + size * 1.4 + 4, stroke: '#4f8ef7', 'stroke-width': '1.5' }));
  } else if (s.type === 'roller') {
    const r = 6;
    const attachY = BEAM_Y + BEAM_H / 2;
    const rollerAngle = s.angle || 0;
    const baseY = attachY + r * 2 + 4;
    // Wrap in a rotated group — pivot at the beam contact point
    const rg = el('g', { transform: `rotate(${rollerAngle}, ${px}, ${attachY})` });
    rg.appendChild(el('circle', { cx: px, cy: attachY + r + 2, r, fill: 'none', stroke: '#3ecf8e', 'stroke-width': '2' }));
    rg.appendChild(el('line', { x1: px - 14, y1: baseY, x2: px + 14, y2: baseY, stroke: '#3ecf8e', 'stroke-width': '1.5' }));
    // Hatch marks on ground line
    for (let d = -10; d <= 10; d += 5) {
      rg.appendChild(el('line', { x1: px + d, y1: baseY, x2: px + d - 3, y2: baseY + 5, stroke: '#3ecf8e', 'stroke-width': '0.75' }));
    }
    g.appendChild(rg);
    // Small angle label when rotated
    if (rollerAngle !== 0) {
      const angLbl = el('text', { x: px + 8, y: attachY - 6, fill: '#3ecf8e', 'font-size': '8', 'text-anchor': 'start' });
      angLbl.textContent = `${rollerAngle}°`;
      g.appendChild(angLbl);
    }
  } else if (s.type === 'fixed') {
    const wallX = s.x <= 0 ? px - 4 : px + 4;
    const wallDir = s.x <= 0 ? -1 : 1;
    g.appendChild(el('rect', { x: wallX, y: BEAM_Y - 28, width: 8, height: 56, fill: 'url(#hatch)', stroke: '#f25f5c', 'stroke-width': '1.5' }));
    // Connection line from beam to wall
    g.appendChild(el('line', { x1: px, y1: BEAM_Y - BEAM_H / 2, x2: px, y2: BEAM_Y + BEAM_H / 2, stroke: '#f25f5c', 'stroke-width': '3' }));
  }

  // Label
  const label = s.type.charAt(0).toUpperCase() + s.type.slice(1);
  const lbl = el('text', { x: px, y: BEAM_Y - BEAM_H / 2 - 8, fill: selected ? '#4f8ef7' : '#555d82', 'font-size': '9', 'text-anchor': 'middle' });
  lbl.textContent = label;
  g.appendChild(lbl);

  addDragHandlers(g, s.id, sx, onDragStart);
  svgEl.appendChild(g);
}

function drawPointLoad(svgEl, ld, sx, selected, onDragStart) {
  const px = sx(ld.x);
  const dir = ld.magnitude < 0 ? 1 : -1; // negative = downward in SVG (y increases down)
  const arrowLen = ARROW_LEN;
  const tipY = BEAM_Y - BEAM_H / 2 * dir;
  const tailY = tipY - dir * arrowLen;
  const color = selected ? '#4f8ef7' : '#ffb347';

  const g = el('g', { style: 'cursor:grab' });
  const pdir = ld.magnitude < 0 ? '↓' : '↑';
  g.setAttribute('data-tooltip', `Point Load: ${fmt(Math.abs(ld.magnitude)/1000, 3)} kN ${pdir} at x = ${ld.x} mm`);
  // Arrow shaft
  g.appendChild(el('line', { x1: px, y1: tailY, x2: px, y2: tipY - dir * 8, stroke: color, 'stroke-width': '2' }));
  // Arrowhead
  const pts = dir === 1
    ? `${px},${tipY} ${px - 6},${tipY - 10} ${px + 6},${tipY - 10}`
    : `${px},${tipY} ${px - 6},${tipY + 10} ${px + 6},${tipY + 10}`;
  g.appendChild(el('polygon', { points: pts, fill: color }));
  // Label
  const absMag = Math.abs(ld.magnitude);
  const dispMag = absMag >= 1000 ? `${fmt(absMag/1000, 2)} kN` : `${fmt(absMag, 0)} N`;
  const lbl = el('text', {
    x: px + 8, y: tailY + (dir === 1 ? -4 : 4),
    fill: color, 'font-size': '10', 'text-anchor': 'start'
  });
  lbl.textContent = dispMag;
  g.appendChild(lbl);

  addDragHandlers(g, ld.id, sx, onDragStart);
  svgEl.appendChild(g);
}

function drawAngledLoad(svgEl, ld, sx, selected, onDragStart) {
  const px = sx(ld.x);
  const angleRad = ld.angle * Math.PI / 180;
  const cosA = Math.cos(angleRad), sinA = Math.sin(angleRad);
  // Force direction in SVG coords (y flipped: positive y = down)
  const fdx = cosA, fdy = -sinA;
  // Tip at beam center
  const tipX = px, tipY = BEAM_Y;
  const len = ARROW_LEN;
  // Tail extends anti-force direction from tip
  const tailX = tipX - fdx * len;
  const tailY = tipY - fdy * len;

  const Fy = ld.magnitude * sinA;
  const Fx = ld.magnitude * cosA;
  const color = selected ? '#4f8ef7' : '#ff7eb3';

  const g = el('g', { style: 'cursor:grab' });
  const Fkn = (Math.abs(ld.magnitude) / 1000).toFixed(2);
  const FxStr = (Fx / 1000).toFixed(2);
  const FyStr = (Fy / 1000).toFixed(2);
  g.setAttribute('data-tooltip', `Angled Load: ${Fkn} kN @ ${ld.angle}° | Fx=${FxStr} kN, Fy=${FyStr} kN at x=${ld.x} mm`);

  // Perpendicular to force direction (for arrowhead wings)
  const nx = fdy, ny = -fdx; // rotate 90° CCW
  const headLen = 10, headW = 5;
  const h1x = tipX - fdx * headLen + nx * headW;
  const h1y = tipY - fdy * headLen + ny * headW;
  const h2x = tipX - fdx * headLen - nx * headW;
  const h2y = tipY - fdy * headLen - ny * headW;

  // Shaft (leave room for arrowhead)
  g.appendChild(el('line', {
    x1: tailX, y1: tailY,
    x2: tipX - fdx * (headLen + 1), y2: tipY - fdy * (headLen + 1),
    stroke: color, 'stroke-width': '2'
  }));
  // Arrowhead at tip
  g.appendChild(el('polygon', {
    points: `${tipX},${tipY} ${h1x},${h1y} ${h2x},${h2y}`,
    fill: color
  }));
  // Label
  const absMag = Math.abs(ld.magnitude);
  const dispMag = absMag >= 1000 ? `${fmt(absMag / 1000, 2)} kN` : `${fmt(absMag, 0)} N`;
  const lbl = el('text', {
    x: tailX + (fdx >= 0 ? -8 : 8), y: tailY - 6,
    fill: color, 'font-size': '10',
    'text-anchor': fdx >= 0 ? 'end' : 'start'
  });
  lbl.textContent = `${dispMag} ∠${ld.angle}°`;
  g.appendChild(lbl);

  addDragHandlers(g, ld.id, sx, onDragStart);
  svgEl.appendChild(g);
}

function drawDistLoad(svgEl, ld, sx, L, selected) {
  const x1px = sx(ld.x1), x2px = sx(ld.x2);
  const w1 = ld.type === 'udl' ? ld.w : ld.w1;
  const w2 = ld.type === 'udl' ? ld.w : ld.w2;
  const maxW = Math.max(Math.abs(w1), Math.abs(w2));
  if (maxW === 0) return;
  const dir = (w1 + w2) < 0 ? 1 : -1;
  const scale = 35 / maxW;
  const h1 = Math.abs(w1) * scale;
  const h2 = Math.abs(w2) * scale;
  const topY1 = BEAM_Y - BEAM_H / 2 - dir * h1;
  const topY2 = BEAM_Y - BEAM_H / 2 - dir * h2;
  const baseY = BEAM_Y - BEAM_H / 2;
  const color = selected ? '#4f8ef7' : '#f9d94e';

  const g = el('g');
  const typeLabel = ld.type === 'udl' ? 'UDL' : 'Triangular Load';
  g.setAttribute('data-tooltip', `${typeLabel}: ${fmt(Math.abs(w1),2)}–${fmt(Math.abs(w2),2)} N/mm from x = ${ld.x1}–${ld.x2} mm`);
  // Filled area
  g.appendChild(el('polygon', {
    points: `${x1px},${baseY} ${x1px},${topY1} ${x2px},${topY2} ${x2px},${baseY}`,
    fill: 'rgba(249,217,78,0.12)', stroke: 'none'
  }));
  // Top outline
  g.appendChild(el('line', { x1: x1px, y1: topY1, x2: x2px, y2: topY2, stroke: color, 'stroke-width': '1.5' }));
  g.appendChild(el('line', { x1: x1px, y1: baseY, x2: x1px, y2: topY1, stroke: color, 'stroke-width': '1' }));
  g.appendChild(el('line', { x1: x2px, y1: baseY, x2: x2px, y2: topY2, stroke: color, 'stroke-width': '1' }));

  // Arrow ticks
  const nArrows = Math.max(3, Math.round((x2px - x1px) / 20));
  for (let i = 0; i <= nArrows; i++) {
    const t = i / nArrows;
    const apx = x1px + t * (x2px - x1px);
    const aw = w1 + (w2 - w1) * t;
    if (Math.abs(aw) < 0.001) continue;
    const ah = Math.abs(aw) * scale;
    const atopY = baseY - dir * ah;
    g.appendChild(el('line', { x1: apx, y1: atopY, x2: apx, y2: baseY - dir * 5, stroke: color, 'stroke-width': '1' }));
    const aPts = dir === 1
      ? `${apx},${baseY} ${apx - 3},${baseY - 7} ${apx + 3},${baseY - 7}`
      : `${apx},${baseY} ${apx - 3},${baseY + 7} ${apx + 3},${baseY + 7}`;
    g.appendChild(el('polygon', { points: aPts, fill: color }));
  }

  // Label
  const wLabel = ld.type === 'udl'
    ? `${fmt(Math.abs(ld.w), 2)} N/mm`
    : `${fmt(Math.abs(w1), 2)}–${fmt(Math.abs(w2), 2)} N/mm`;
  const midPx = (x1px + x2px) / 2;
  const midTopY = (topY1 + topY2) / 2;
  const lbl = el('text', { x: midPx, y: midTopY - dir * 8, fill: color, 'font-size': '10', 'text-anchor': 'middle' });
  lbl.textContent = wLabel;
  g.appendChild(lbl);

  svgEl.appendChild(g);
}

function drawTentLoad(svgEl, ld, sx, selected, onDragStart) {
  // x_peak = apex of triangle; centroid = (x1 + x_peak + x2)/3 = x_cm
  const x_peak = Math.max(ld.x1, Math.min(ld.x2, 3 * ld.x_cm - ld.x1 - ld.x2));
  const x1px  = sx(ld.x1);
  const xppx  = sx(x_peak);   // apex pixel position
  const xcpx  = sx(ld.x_cm);  // CoM pixel position (for marker only)
  const x2px  = sx(ld.x2);
  const dir = ld.F < 0 ? 1 : -1; // F<0 = downward = arrows point down in SVG
  const w_peak = Math.abs(ld.F) * 2 / (ld.x2 - ld.x1);
  const scale = 40 / w_peak; // peak height in SVG px
  const peakH = w_peak * scale; // = 40
  const baseY = BEAM_Y - BEAM_H / 2;
  const peakY = baseY - dir * peakH;
  const color = selected ? '#4f8ef7' : '#f9d94e';

  const g = el('g', { style: 'cursor:grab' });
  const kg = Math.abs(ld.F / 9.81).toFixed(1);
  g.setAttribute('data-tooltip', `Weight Load: ${kg} kg (${fmt(Math.abs(ld.F),0)} N) ↓, CoM x̄ = ${(ld.x_cm/1000).toFixed(3)} m, span ${ld.x1}–${ld.x2} mm`);

  // Filled tent (apex at x_peak)
  g.appendChild(el('polygon', {
    points: `${x1px},${baseY} ${xppx},${peakY} ${x2px},${baseY}`,
    fill: 'rgba(249,217,78,0.15)', stroke: 'none'
  }));
  // Outline
  g.appendChild(el('polyline', {
    points: `${x1px},${baseY} ${xppx},${peakY} ${x2px},${baseY}`,
    stroke: color, 'stroke-width': '1.5', fill: 'none'
  }));

  // Arrow ticks along both slopes (from x1→x_peak and x_peak→x2)
  const nArrows = 6;
  const signedPeak = w_peak * dir; // signed peak intensity for arrow direction
  for (let side = 0; side < 2; side++) {
    const ax1 = side === 0 ? ld.x1  : x_peak;
    const ax2 = side === 0 ? x_peak : ld.x2;
    const aw1 = side === 0 ? 0           : signedPeak;
    const aw2 = side === 0 ? signedPeak  : 0;
    for (let i = 1; i <= nArrows; i++) {
      const t = i / (nArrows + 1);
      const xi = ax1 + t * (ax2 - ax1);
      const wi = aw1 + (aw2 - aw1) * t; // signed intensity
      if (Math.abs(wi) < 0.001) continue;
      const apx = sx(xi);
      const ah = Math.abs(wi) * scale;
      const atopY = baseY - Math.sign(wi) * ah;
      g.appendChild(el('line', { x1: apx, y1: atopY, x2: apx, y2: baseY - Math.sign(wi) * 5, stroke: color, 'stroke-width': '1' }));
      const aPts = Math.sign(wi) === -1  // downward: arrowhead at bottom (baseY)
        ? `${apx},${baseY} ${apx - 3},${baseY - 7} ${apx + 3},${baseY - 7}`
        : `${apx},${baseY} ${apx - 3},${baseY + 7} ${apx + 3},${baseY + 7}`;
      g.appendChild(el('polygon', { points: aPts, fill: color }));
    }
  }

  // CoM marker — dashed vertical line + diamond at CoM x̄ (NOT at peak)
  const comLineTopY = Math.min(peakY, baseY - dir * (Math.abs(xcpx - xppx) > 1 ? 5 : peakH * 0.5));
  g.appendChild(el('line', { x1: xcpx, y1: baseY, x2: xcpx, y2: baseY - dir * peakH * 0.6,
    stroke: color, 'stroke-width': '1', 'stroke-dasharray': '3,2', 'pointer-events': 'none' }));
  const dm = 4;
  const diamY = baseY - dir * peakH * 0.6;
  g.appendChild(el('polygon', {
    points: `${xcpx},${diamY - dm} ${xcpx + dm},${diamY} ${xcpx},${diamY + dm} ${xcpx - dm},${diamY}`,
    fill: color, 'pointer-events': 'none'
  }));

  // Labels — force label near peak, CoM position near base
  const dispF = Math.abs(ld.F) >= 1000 ? `${fmt(Math.abs(ld.F) / 1000, 2)} kN` : `${fmt(Math.abs(ld.F), 0)} N`;
  const lbl = el('text', { x: xppx + 6, y: peakY + (dir === 1 ? -4 : 8), fill: color, 'font-size': '10', 'text-anchor': 'start' });
  lbl.textContent = dispF;
  g.appendChild(lbl);
  const xcmLbl = el('text', { x: xcpx, y: baseY + 14, fill: color, 'font-size': '9', 'text-anchor': 'middle' });
  xcmLbl.textContent = `x̄=${(ld.x_cm / 1000).toFixed(3)}m`;
  g.appendChild(xcmLbl);

  addDragHandlers(g, ld.id, sx, onDragStart);
  svgEl.appendChild(g);
}

function drawMomentLoad(svgEl, ld, sx, selected, onDragStart) {
  const px = sx(ld.x);
  const color = selected ? '#4f8ef7' : '#c77dff';
  const r = 16;
  const dir = ld.magnitude > 0 ? 1 : -1; // +1 = CCW

  const g = el('g', { style: 'cursor:grab' });
  const dirLabel = ld.magnitude > 0 ? 'CCW (+)' : 'CW (−)';
  g.setAttribute('data-tooltip', `Applied Moment: ${fmt(Math.abs(ld.magnitude)/1e6, 3)} kN·m ${dirLabel} at x = ${ld.x} mm`);
  // Arc (3/4 circle)
  const startAngle = -60 * (Math.PI / 180);
  const endAngle   = 240 * (Math.PI / 180);
  const arcX1 = px + r * Math.cos(startAngle);
  const arcY1 = BEAM_Y + r * Math.sin(startAngle) * dir;
  const arcX2 = px + r * Math.cos(endAngle);
  const arcY2 = BEAM_Y + r * Math.sin(endAngle) * dir;
  g.appendChild(el('path', {
    d: `M ${arcX1} ${arcY1} A ${r} ${r} 0 1 ${dir > 0 ? 1 : 0} ${arcX2} ${arcY2}`,
    stroke: color, 'stroke-width': '2', fill: 'none'
  }));
  // Arrowhead at end of arc
  g.appendChild(el('circle', { cx: arcX2, cy: arcY2, r: '3', fill: color }));

  const magNm = Math.abs(ld.magnitude);
  const dispM = magNm >= 1e6 ? `${fmt(magNm/1e6, 2)} kN·m` : `${fmt(magNm/1000, 2)} N·m`;
  const lbl = el('text', { x: px + r + 6, y: BEAM_Y - 4, fill: color, 'font-size': '10', 'text-anchor': 'start' });
  lbl.textContent = dispM;
  g.appendChild(lbl);

  addDragHandlers(g, ld.id, sx, onDragStart);
  svgEl.appendChild(g);
}

function drawReaction(svgEl, r, sx, L) {
  const color = '#3ecf8e';
  const px = sx(r.x);

  // Vertical (Fy) component
  if (r.Fy && Math.abs(r.Fy) >= 0.001) {
    const dir = r.Fy > 0 ? -1 : 1; // upward reaction = negative y in SVG
    const arrowLen = 36;
    const tipY = BEAM_Y + BEAM_H / 2;
    const tailY = tipY + dir * arrowLen;

    const g = el('g', { 'pointer-events': 'none' });
    const dirLabel = r.Fy > 0 ? '↑ upward' : '↓ downward';
    let tip = `Reaction: ${fmt(Math.abs(r.Fy)/1000, 3)} kN ${dirLabel} at x = ${r.x} mm`;
    if (r.Fx && Math.abs(r.Fx) >= 0.001) tip += ` | Hx = ${fmt(r.Fx/1000, 3)} kN`;
    g.setAttribute('data-tooltip', tip);
    g.appendChild(el('line', { x1: px, y1: tailY, x2: px, y2: tipY + dir * 8, stroke: color, 'stroke-width': '1.5', 'stroke-dasharray': '3,3' }));
    const pts = dir === -1
      ? `${px},${tipY} ${px - 5},${tipY + 10} ${px + 5},${tipY + 10}`
      : `${px},${tipY} ${px - 5},${tipY - 10} ${px + 5},${tipY - 10}`;
    g.appendChild(el('polygon', { points: pts, fill: color }));
    const dispR = Math.abs(r.Fy) >= 1000 ? `${fmt(Math.abs(r.Fy)/1000, 2)} kN` : `${fmt(Math.abs(r.Fy), 0)} N`;
    const anchor = L && r.x > L * 0.9 ? 'end' : 'start';
    const offsetX = anchor === 'end' ? -6 : 6;
    const lbl = el('text', { x: px + offsetX, y: tailY + 12, fill: color, 'font-size': '10', 'text-anchor': anchor });
    lbl.textContent = dispR;
    g.appendChild(lbl);
    svgEl.appendChild(g);
  }

  // Horizontal (Fx) component — shown as a horizontal dashed arrow at beam level
  if (r.Fx && Math.abs(r.Fx) >= 0.001) {
    const dir = r.Fx > 0 ? 1 : -1; // rightward = positive x
    const arrowLen = 32;
    const tipX = px;
    const tailX = tipX - dir * arrowLen;
    const cy = BEAM_Y;

    const g = el('g', { 'pointer-events': 'none' });
    g.setAttribute('data-tooltip', `Horizontal Reaction: Hx = ${fmt(r.Fx/1000, 3)} kN at x = ${r.x} mm`);
    g.appendChild(el('line', { x1: tailX, y1: cy, x2: tipX - dir * 8, y2: cy, stroke: color, 'stroke-width': '1.5', 'stroke-dasharray': '3,3' }));
    const pts = dir === 1
      ? `${tipX},${cy} ${tipX - 10},${cy - 5} ${tipX - 10},${cy + 5}`
      : `${tipX},${cy} ${tipX + 10},${cy - 5} ${tipX + 10},${cy + 5}`;
    g.appendChild(el('polygon', { points: pts, fill: color }));
    const dispHx = Math.abs(r.Fx) >= 1000 ? `${fmt(Math.abs(r.Fx)/1000, 2)} kN` : `${fmt(Math.abs(r.Fx), 0)} N`;
    const anchor = dir === 1 ? 'end' : 'start';
    const lbl = el('text', { x: tailX + (dir === 1 ? -4 : 4), y: cy - 6, fill: color, 'font-size': '9', 'text-anchor': anchor });
    lbl.textContent = `Hx=${dispHx}`;
    g.appendChild(lbl);
    svgEl.appendChild(g);
  }
}

function addDragHandlers(g, id, sx, onDragStart) {
  g.addEventListener('mousedown', e => {
    e.stopPropagation();
    onDragStart(id, e);
  });
}

// ---- SFD / BMD / DEFLECTION ----

const DIAG_H  = 100; // diagram SVG height
const DIAG_PAD_Y = 14; // top/bottom padding in diagram

export function renderDiagram(svgEl, xArr, yArr, colorPos, colorNeg, unitLabel, L) {
  const svgW = svgEl.clientWidth || 600;
  svgEl.setAttribute('viewBox', `0 0 ${svgW} ${DIAG_H}`);
  svgEl.setAttribute('height', DIAG_H);
  svgEl.innerHTML = '';

  const n = xArr.length;
  const sx = makeScaleX(L, svgW);
  const availH = DIAG_H - 2 * DIAG_PAD_Y;
  const axisY = DIAG_H / 2;

  // Find max abs value
  let maxAbs = 0;
  for (let i = 0; i < n; i++) if (Math.abs(yArr[i]) > maxAbs) maxAbs = Math.abs(yArr[i]);

  const sy = v => maxAbs > 0 ? axisY - (v / maxAbs) * (availH / 2) : axisY;

  // Axis
  svgEl.appendChild(el('line', {
    x1: sx(0), y1: axisY, x2: sx(L), y2: axisY,
    stroke: '#2e3450', 'stroke-width': '1'
  }));

  if (maxAbs === 0) return;

  // Build positive and negative path segments
  let posPath = '', negPath = '';
  let posOpen = false, negOpen = false;

  for (let i = 0; i < n; i++) {
    const px = sx(xArr[i]);
    const py = sy(yArr[i]);
    const axY = axisY;

    if (yArr[i] >= 0) {
      if (!posOpen) { posPath += `M ${px} ${axY} L ${px} ${py}`; posOpen = true; }
      else posPath += ` L ${px} ${py}`;
      if (negOpen) { negPath += ` L ${px} ${axY}`; negOpen = false; }
    } else {
      if (!negOpen) { negPath += `M ${px} ${axY} L ${px} ${py}`; negOpen = true; }
      else negPath += ` L ${px} ${py}`;
      if (posOpen) { posPath += ` L ${px} ${axY}`; posOpen = false; }
    }
  }
  if (posOpen) posPath += ` L ${sx(L)} ${axisY}`;
  if (negOpen) negPath += ` L ${sx(L)} ${axisY}`;

  // Render filled areas
  if (posPath) svgEl.appendChild(el('path', { d: posPath, fill: colorPos, stroke: colorPos.replace('0.7', '1').replace('0.8', '1'), 'stroke-width': '1.5', 'stroke-linejoin': 'round' }));
  if (negPath) svgEl.appendChild(el('path', { d: negPath, fill: colorNeg, stroke: colorNeg.replace('0.7', '1').replace('0.8', '1'), 'stroke-width': '1.5', 'stroke-linejoin': 'round' }));

  // Max/min labels
  let maxV = yArr[0], minV = yArr[0], maxI = 0, minI = 0;
  for (let i = 1; i < n; i++) {
    if (yArr[i] > maxV) { maxV = yArr[i]; maxI = i; }
    if (yArr[i] < minV) { minV = yArr[i]; minI = i; }
  }

  function addLabel(idx, val) {
    const px = sx(xArr[idx]);
    const py = sy(val);
    const anchor = px < svgW * 0.8 ? 'start' : 'end';
    const offsetX = anchor === 'start' ? 5 : -5;
    const offsetY = val >= 0 ? -4 : 10;
    const lbl = el('text', { x: px + offsetX, y: py + offsetY, fill: '#8891b0', 'font-size': '9.5', 'text-anchor': anchor });
    lbl.textContent = sigFmt(val);
    svgEl.appendChild(lbl);
    svgEl.appendChild(el('circle', { cx: px, cy: py, r: '2.5', fill: '#8891b0' }));
  }

  if (Math.abs(maxV) > 1e-9) addLabel(maxI, maxV);
  if (Math.abs(minV) > 1e-9 && minI !== maxI) addLabel(minI, minV);

  // Y-axis labels
  const topLbl = el('text', { x: PAD_X - 2, y: DIAG_PAD_Y + 3, fill: '#555d82', 'font-size': '8.5', 'text-anchor': 'end' });
  topLbl.textContent = sigFmt(maxAbs);
  svgEl.appendChild(topLbl);
  const botLbl = el('text', { x: PAD_X - 2, y: DIAG_H - DIAG_PAD_Y + 3, fill: '#555d82', 'font-size': '8.5', 'text-anchor': 'end' });
  botLbl.textContent = sigFmt(-maxAbs);
  svgEl.appendChild(botLbl);

  // Crosshair event
  svgEl._scaleX = sx;
  svgEl._scaleY = sy;
  svgEl._yArr = yArr;
  svgEl._xArr = xArr;
  svgEl._L = L;
  svgEl._unit = unitLabel;
}

// Add crosshair to all diagrams on mousemove
export function addCrosshair(svgEls, L) {
  const allSvgs = [...svgEls];
  for (const svgEl of allSvgs) {
    svgEl.addEventListener('mousemove', e => {
      const rect = svgEl.getBoundingClientRect();
      const svgW = svgEl.clientWidth;
      const px = e.clientX - rect.left;
      const beamX = Math.max(0, Math.min(L, (px - PAD_X) / (svgW - 2 * PAD_X) * L));

      for (const s of allSvgs) {
        let line = s.querySelector('.crosshair-line');
        if (!line) {
          line = document.createElementNS(SVG_NS, 'line');
          line.setAttribute('class', 'crosshair-line');
          line.setAttribute('stroke', '#555d82');
          line.setAttribute('stroke-width', '0.75');
          line.setAttribute('stroke-dasharray', '3,3');
          line.setAttribute('pointer-events', 'none');
          s.appendChild(line);
        }
        const spx = (s._scaleX || makeScaleX(L, s.clientWidth))(beamX);
        line.setAttribute('x1', spx); line.setAttribute('y1', '0');
        line.setAttribute('x2', spx); line.setAttribute('y2', s.getAttribute('height') || DIAG_H);
        line.style.display = '';

        // Update tooltip value
        if (s._xArr && s._yArr) {
          const n = s._xArr.length;
          const idx = Math.round(beamX / L * (n - 1));
          const val = s._yArr[Math.min(idx, n - 1)];
          let tip = s._tooltip;
          if (!tip) {
            tip = document.createElementNS(SVG_NS, 'text');
            tip.setAttribute('class', 'crosshair-tip');
            tip.setAttribute('font-size', '9.5');
            tip.setAttribute('fill', '#8891b0');
            tip.setAttribute('pointer-events', 'none');
            s.appendChild(tip);
            s._tooltip = tip;
          }
          const svgH = parseFloat(s.getAttribute('height') || DIAG_H);
          tip.setAttribute('x', spx + 4);
          tip.setAttribute('y', svgH / 2 - 3);
          tip.textContent = sigFmt(val) + (s._unit ? ' ' + s._unit : '');
        }
      }
    });

    svgEl.addEventListener('mouseleave', () => {
      for (const s of allSvgs) {
        const line = s.querySelector('.crosshair-line');
        if (line) line.style.display = 'none';
        if (s._tooltip) s._tooltip.textContent = '';
      }
    });
  }
}

export { makeScaleX };

export function annotateZeroCrossings(sfdSvgEl, bmdSvgEl, xArr, shearArr, momentArr, L) {
  const svgW = sfdSvgEl.clientWidth || 600;
  const sx = makeScaleX(L, svgW);
  const n = xArr.length;

  for (let i = 1; i < n; i++) {
    if (shearArr[i-1] * shearArr[i] < 0) {
      // Linear interpolation for zero crossing
      const t = shearArr[i-1] / (shearArr[i-1] - shearArr[i]);
      const xZero = xArr[i-1] + t * (xArr[i] - xArr[i-1]);
      const px = sx(xZero);

      // Mark on SFD
      const sfdMark = document.createElementNS(SVG_NS, 'circle');
      sfdMark.setAttribute('cx', px); sfdMark.setAttribute('cy', DIAG_H/2);
      sfdMark.setAttribute('r', '3'); sfdMark.setAttribute('fill', '#8891b0');
      sfdMark.setAttribute('pointer-events', 'none');
      sfdSvgEl.appendChild(sfdMark);

      // Vertical dashed line on BMD at same x
      const bmdLine = document.createElementNS(SVG_NS, 'line');
      bmdLine.setAttribute('x1', px); bmdLine.setAttribute('y1', 0);
      bmdLine.setAttribute('x2', px); bmdLine.setAttribute('y2', DIAG_H);
      bmdLine.setAttribute('stroke', '#555d82'); bmdLine.setAttribute('stroke-width', '0.75');
      bmdLine.setAttribute('stroke-dasharray', '3,2'); bmdLine.setAttribute('pointer-events', 'none');
      bmdSvgEl.appendChild(bmdLine);

      // X label on SFD
      const lbl = document.createElementNS(SVG_NS, 'text');
      lbl.setAttribute('x', px + 3); lbl.setAttribute('y', DIAG_H/2 - 5);
      lbl.setAttribute('fill', '#8891b0'); lbl.setAttribute('font-size', '8');
      lbl.setAttribute('pointer-events', 'none');
      lbl.textContent = `${(xZero/1000).toFixed(3)}m`;
      sfdSvgEl.appendChild(lbl);
    }
  }
}
