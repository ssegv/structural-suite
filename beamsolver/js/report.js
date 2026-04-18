// PDF report generator — builds a printable view and triggers window.print()

import { solve } from './solver.js?v=16';
import { renderBeam, renderDiagram } from './diagram.js?v=16';

function fmt(v, dec = 2) {
  if (v === null || v === undefined || isNaN(v) || !isFinite(v)) return '—';
  return parseFloat(v.toFixed(dec)).toLocaleString('en-US', { maximumFractionDigits: dec });
}

function cloneSVG(sourceId) {
  const source = document.getElementById(sourceId);
  if (!source) return null;
  const clone = source.cloneNode(true);
  clone.removeAttribute('id');
  // Remove interactive overlay and crosshair elements
  clone.querySelectorAll('rect[fill="transparent"], .crosshair-line, .crosshair-tip').forEach(e => e.remove());
  clone.style.cssText = 'width:100%;height:auto;display:block;';
  return clone;
}

function buildOffscreenBeamSVG(state, svgWidth) {
  const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svgEl.style.cssText = 'width:100%;height:auto;display:block;';
  // We need a container to give clientWidth — but since we're off-screen we pass width manually.
  // Override clientWidth via a getter trick won't work; instead we set a viewBox after.
  // renderBeam uses svgEl.clientWidth || 600, so off-screen it gets 600.
  renderBeam(state, svgEl, () => {}, () => {});
  return svgEl;
}

function buildOffscreenDiagramSVG(xArr, yArr, colorPos, colorNeg, unitLabel, L, svgWidth) {
  const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svgEl.style.cssText = 'width:100%;height:auto;display:block;';
  renderDiagram(svgEl, xArr, yArr, colorPos, colorNeg, unitLabel, L);
  return svgEl;
}

function buildScenarioReport(state, result, index) {
  const { beam, supports, loads } = state;
  const { section: sec, material, length: L } = beam;
  const Lm = (L / 1000).toFixed(3);
  const solved = result && !result.error && result.diagrams;

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    + ' — ' + now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  const wrap = document.createElement('div');
  wrap.className = 'rpt-wrap';

  // ---- Report header
  const hdr = document.createElement('div');
  hdr.className = 'rpt-header';
  hdr.innerHTML = `
    <div class="rpt-title">Beam Solver — Structural Analysis Report</div>
    <div class="rpt-date">${dateStr}</div>
    <div class="rpt-rule"></div>
  `;
  wrap.appendChild(hdr);

  // ---- Problem Definition
  const supText = supports.length > 0
    ? supports.map(s => `${s.type.charAt(0).toUpperCase() + s.type.slice(1)} at x = ${(s.x / 1000).toFixed(3)} m`).join('; ')
    : 'None';

  const loadRows = loads.length > 0
    ? loads.map(ld => {
        if (ld.type === 'point')
          return `<tr><td>Point Load</td><td>${fmt(Math.abs(ld.magnitude) / 1000, 3)} kN ${ld.magnitude < 0 ? '↓ Downward' : '↑ Upward'}</td><td>x = ${(ld.x / 1000).toFixed(3)} m</td></tr>`;
        if (ld.type === 'udl')
          return `<tr><td>Uniform Distributed Load</td><td>${fmt(Math.abs(ld.w), 3)} N/mm ${ld.w < 0 ? '↓' : '↑'}</td><td>${(ld.x1 / 1000).toFixed(3)} – ${(ld.x2 / 1000).toFixed(3)} m</td></tr>`;
        if (ld.type === 'triangular')
          return `<tr><td>Triangular Load</td><td>${fmt(Math.abs(ld.w1), 3)} – ${fmt(Math.abs(ld.w2), 3)} N/mm</td><td>${(ld.x1 / 1000).toFixed(3)} – ${(ld.x2 / 1000).toFixed(3)} m</td></tr>`;
        if (ld.type === 'moment')
          return `<tr><td>Applied Moment</td><td>${fmt(Math.abs(ld.magnitude) / 1e6, 3)} kN·m ${ld.magnitude > 0 ? 'CCW ↺' : 'CW ↻'}</td><td>x = ${(ld.x / 1000).toFixed(3)} m</td></tr>`;
        if (ld.type === 'tent') {
          const kg     = Math.abs(ld.F) / 9.81;
          const wpeak  = 2 * Math.abs(ld.F) / (ld.x2 - ld.x1);
          return `<tr><td>Asymmetric Weight</td><td>${fmt(kg,1)} kg (${fmt(Math.abs(ld.F),1)} N) ${ld.F < 0 ? '↓' : '↑'}, w<sub>peak</sub> = ${fmt(wpeak,3)} N/mm, CoM x̄ = ${(ld.x_cm/1000).toFixed(3)} m</td><td>${(ld.x1/1000).toFixed(3)} – ${(ld.x2/1000).toFixed(3)} m</td></tr>`;
        }
        if (ld.type === 'angled') {
          const Fy = ld.magnitude * Math.sin(ld.angle * Math.PI / 180);
          const Fx = ld.magnitude * Math.cos(ld.angle * Math.PI / 180);
          return `<tr><td>Angled Load</td><td>${fmt(Math.abs(ld.magnitude)/1000,3)} kN ∠${ld.angle}° | Fx=${fmt(Fx/1000,3)} kN, Fy=${fmt(Fy/1000,3)} kN</td><td>x = ${(ld.x/1000).toFixed(3)} m</td></tr>`;
        }
        return '';
      }).join('')
    : '<tr><td colspan="3" style="color:#6b7280;font-style:italic">No loads applied</td></tr>';

  const probDiv = document.createElement('div');
  probDiv.className = 'rpt-section';
  probDiv.innerHTML = `
    <div class="rpt-section-title">Problem Definition</div>
    <table class="rpt-table">
      <tbody>
        <tr><th>Beam Length</th><td>${Lm} m (${L.toLocaleString()} mm)</td></tr>
        <tr><th>Material</th><td>${material ? `${material.name} — E = ${fmt(material.E, 0)} MPa, Fy = ${fmt(material.Fy, 0)} MPa` : '<em>Not selected</em>'}</td></tr>
        <tr><th>Cross-Section</th><td>${sec ? sec.name : '<em>Not selected</em>'}</td></tr>
        <tr><th>Supports</th><td>${supText}</td></tr>
      </tbody>
    </table>
    <div class="rpt-subsection-title">Applied Loads</div>
    <table class="rpt-table">
      <thead><tr><th>Type</th><th>Magnitude</th><th>Position</th></tr></thead>
      <tbody>${loadRows}</tbody>
    </table>
  `;
  wrap.appendChild(probDiv);

  // ---- Section + Material Properties
  if (sec && material) {
    const EI = material.E * sec.Ix;
    const secDiv = document.createElement('div');
    secDiv.className = 'rpt-section';
    secDiv.innerHTML = `
      <div class="rpt-section-title">Cross-Section &amp; Material Properties</div>
      <table class="rpt-table rpt-table-2col">
        <tbody>
          <tr><th>Area A</th><td>${fmt(sec.A, 1)} mm²</td><th>Second Moment of Area Ix</th><td>${fmt(sec.Ix, 0)} mm⁴</td></tr>
          <tr><th>Section Modulus Sx</th><td>${fmt(sec.Sx, 0)} mm³</td><th>Extreme Fiber Distance c</th><td>${fmt(sec.c, 1)} mm</td></tr>
          <tr><th>Elastic Modulus E</th><td>${fmt(material.E, 0)} MPa</td><th>Yield Strength Fy</th><td>${fmt(material.Fy, 0)} MPa</td></tr>
          <tr><th>Flexural Rigidity EI</th><td colspan="3">${fmt(EI, 0)} N·mm²</td></tr>
        </tbody>
      </table>
    `;
    wrap.appendChild(secDiv);
  }

  // ---- Beam Diagram (render off-screen SVG)
  const beamSvg = buildOffscreenBeamSVG(state, 600);
  if (beamSvg) {
    const beamDiv = document.createElement('div');
    beamDiv.className = 'rpt-section';
    beamDiv.innerHTML = '<div class="rpt-section-title">Beam Configuration</div>';
    const svgWrap = document.createElement('div');
    svgWrap.className = 'rpt-svg-dark';
    svgWrap.appendChild(beamSvg);
    beamDiv.appendChild(svgWrap);
    wrap.appendChild(beamDiv);
  }

  // ---- Results
  if (solved) {
    const { reactions, maxima, factorOfSafety } = result;
    const FS = factorOfSafety;
    const fsClass = FS >= 2 ? 'rpt-ok' : FS >= 1 ? 'rpt-warn' : 'rpt-crit';
    const fsLabel = FS >= 2 ? 'Adequate (FS ≥ 2.0)' : FS >= 1.5 ? 'Marginal (1.5 ≤ FS < 2.0)' : FS >= 1 ? 'Warning (FS < 1.5)' : 'OVERSTRESSED (FS < 1.0)';

    const reactRows = reactions.map((r, i) => {
      const label = `${r.type === 'fixed' ? 'Fixed' : 'Reaction'} at x = ${(r.x / 1000).toFixed(3)} m`;
      const mRow = r.Mz ? `<tr><td>${label} — Moment</td><td>${fmt(r.Mz / 1e6, 3)} kN·m</td></tr>` : '';
      const hRow = (r.Fx && Math.abs(r.Fx) > 0.001) ? `<tr><td>${label} — Horizontal Hx</td><td>${fmt(r.Fx / 1000, 3)} kN</td></tr>` : '';
      return `<tr><td>${label} — Vertical Ry</td><td>${fmt(r.Fy / 1000, 3)} kN</td></tr>${hRow}${mRow}`;
    }).join('');

    const Loverδ = Math.abs(maxima.deflection.value) > 1e-6
      ? `L/${fmt(L / Math.abs(maxima.deflection.value), 0)}`
      : 'L/∞';

    const resDiv = document.createElement('div');
    resDiv.className = 'rpt-section';
    resDiv.innerHTML = `
      <div class="rpt-section-title">Results</div>
      <div class="rpt-subsection-title">Reactions</div>
      <table class="rpt-table">
        <tbody>${reactRows}</tbody>
      </table>
      <div class="rpt-subsection-title">Maxima</div>
      <table class="rpt-table">
        <thead><tr><th>Quantity</th><th>Value</th><th>Location</th></tr></thead>
        <tbody>
          <tr><td>Maximum Shear V<sub>max</sub></td><td>${fmt(maxima.shear.value / 1000, 3)} kN</td><td>x = ${(maxima.shear.x / 1000).toFixed(3)} m</td></tr>
          <tr><td>Maximum Moment M<sub>max</sub></td><td>${fmt(maxima.moment.value / 1e6, 3)} kN·m</td><td>x = ${(maxima.moment.x / 1000).toFixed(3)} m</td></tr>
          <tr><td>Maximum Bending Stress σ<sub>max</sub></td><td>${fmt(maxima.stress.value, 2)} MPa</td><td>—</td></tr>
          <tr><td>Maximum Deflection δ<sub>max</sub></td><td>${fmt(maxima.deflection.value, 3)} mm (${Loverδ})</td><td>x = ${(maxima.deflection.x / 1000).toFixed(3)} m</td></tr>
          <tr class="${fsClass}"><td><strong>Factor of Safety FS = Fy / σ<sub>max</sub></strong></td><td><strong>${fmt(FS, 2)}</strong></td><td>${fsLabel}</td></tr>
        </tbody>
      </table>
    `;
    wrap.appendChild(resDiv);
  }

  // ---- Structural Diagrams (new page)
  if (solved) {
    const { x, shear, moment, deflection } = result.diagrams;
    const diagDiv = document.createElement('div');
    diagDiv.className = 'rpt-section rpt-page-break';
    diagDiv.innerHTML = '<div class="rpt-section-title">Structural Diagrams</div>';

    const diagDefs = [
      { yArr: Array.from(shear).map(v => v / 1000),   colorPos: 'rgba(79,142,247,0.5)',  colorNeg: 'rgba(242,95,92,0.5)',  unit: 'kN',   title: 'Shear Force Diagram (kN)' },
      { yArr: Array.from(moment).map(v => v / 1e6),   colorPos: 'rgba(62,207,142,0.5)',  colorNeg: 'rgba(249,90,78,0.5)',  unit: 'kN·m', title: 'Bending Moment Diagram (kN·m)' },
      { yArr: Array.from(deflection),                  colorPos: 'rgba(124,92,252,0.5)',  colorNeg: 'rgba(124,92,252,0.35)',unit: 'mm',   title: 'Deflection Diagram (mm)' },
    ];

    for (const { yArr, colorPos, colorNeg, unit, title } of diagDefs) {
      const diagSvg = buildOffscreenDiagramSVG(x, yArr, colorPos, colorNeg, unit, L, 600);
      const sub = document.createElement('div');
      sub.className = 'rpt-diagram-block';
      sub.innerHTML = `<div class="rpt-diagram-label">${title}</div>`;
      const svgWrap = document.createElement('div');
      svgWrap.className = 'rpt-svg-dark';
      svgWrap.appendChild(diagSvg);
      sub.appendChild(svgWrap);
      diagDiv.appendChild(sub);
    }
    wrap.appendChild(diagDiv);
  }

  // ---- Step-by-Step Equations (from live DOM for active scenario, empty otherwise)
  const eqPanelEl = document.getElementById('eq-panel');
  const hasEqs = eqPanelEl && !eqPanelEl.querySelector('.hint') && eqPanelEl.innerHTML.trim();
  if (hasEqs && solved) {
    const eqDiv = document.createElement('div');
    eqDiv.className = 'rpt-section rpt-page-break rpt-eq-section';
    const eqTitle = document.createElement('div');
    eqTitle.className = 'rpt-section-title';
    eqTitle.textContent = 'Step-by-Step Equations';
    eqDiv.appendChild(eqTitle);
    const eqContent = document.createElement('div');
    eqContent.className = 'rpt-eq-body';
    eqContent.innerHTML = eqPanelEl.innerHTML;
    eqDiv.appendChild(eqContent);
    wrap.appendChild(eqDiv);
  }

  // ---- Footer
  const footer = document.createElement('div');
  footer.className = 'rpt-footer';
  footer.textContent = 'Generated by Beam Solver · Structural Analysis · Metric (N, mm, MPa)';
  wrap.appendChild(footer);

  return wrap;
}

export function exportPDF(state, result) {
  const container = document.getElementById('print-report');
  container.innerHTML = '';
  const div = buildScenarioReport(state, result, 0);
  container.appendChild(div);
  window.print();
}

export function exportMultiPDF(scenarioIds, allScenarios, currentState) {
  const container = document.getElementById('print-report');
  container.innerHTML = '';

  for (let i = 0; i < scenarioIds.length; i++) {
    const id = scenarioIds[i];
    const snapshot = allScenarios.find(s => s.id === id);
    if (!snapshot) continue;

    // Build temporary state for this scenario
    const tempState = {
      beam: snapshot.beam || currentState.beam,
      supports: snapshot.supports || [],
      loads: snapshot.loads || [],
    };

    // Re-solve
    const tempResult = solve(tempState);

    // Build the scenario report section
    const div = buildScenarioReport(tempState, tempResult, i);
    if (i > 0) div.classList.add('rpt-page-break');
    container.appendChild(div);
  }

  window.print();
}
