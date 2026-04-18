// Step-by-step equation rendering using KaTeX — metric units (N, mm, MPa)

function kt(latex) {
  if (!window.katex) return `<span class="eq-formula">${latex}</span>`;
  try {
    return `<span class="eq-formula">${window.katex.renderToString(latex, { throwOnError: false, displayMode: false })}</span>`;
  } catch {
    return `<span class="eq-formula">${latex}</span>`;
  }
}

function fmt(v, dec = 2) {
  if (isNaN(v) || !isFinite(v)) return '?';
  return parseFloat(v.toFixed(dec)).toLocaleString('en-US', { maximumFractionDigits: dec });
}


function row(label, formula, extra = '') {
  return `<div class="eq-row"><span class="eq-label">${label}</span>${formula}${extra ? `<div class="eq-result">${extra}</div>` : ''}</div>`;
}

function section(title, content) {
  return `<div class="eq-section"><div class="eq-section-title">${title}</div>${content}</div>`;
}

export function renderEquations(state, result) {
  const el = document.getElementById('eq-panel');
  if (!result) {
    el.innerHTML = '<p class="hint">Add supports and loads to see equations</p>';
    return;
  }

  const { beam, supports, loads } = state;
  const { section: sec, material, length: L } = beam;
  const Lm = L / 1000; // mm → m
  const { reactions, maxima, factorOfSafety, EI, c, determinacyType } = result;

  let html = '';

  // ---- 1. SYSTEM ----
  const supDescr = supports.map(s => `${s.type} at ${(s.x/1000).toFixed(3)} m`).join(', ');
  const loadDescr = loads.length > 0 ? loads.map(ld => {
    if (ld.type === 'point') return `${(Math.abs(ld.magnitude)/1000).toFixed(2)} kN ${ld.magnitude < 0 ? '↓' : '↑'} at ${(ld.x/1000).toFixed(3)} m`;
    if (ld.type === 'udl')   return `${Math.abs(ld.w).toFixed(2)} N/mm UDL ${(ld.x1/1000).toFixed(2)}–${(ld.x2/1000).toFixed(2)} m`;
    if (ld.type === 'triangular') return `Tri ${Math.abs(ld.w1).toFixed(2)}–${Math.abs(ld.w2).toFixed(2)} N/mm`;
    if (ld.type === 'moment') return `${(Math.abs(ld.magnitude)/1e6).toFixed(2)} kN·m moment at ${(ld.x/1000).toFixed(3)} m`;
    if (ld.type === 'tent')   return `${(Math.abs(ld.F)/9.81).toFixed(1)} kg weight ${ld.F < 0 ? '↓' : '↑'} (${Math.abs(ld.F).toFixed(1)} N), CoM at ${(ld.x_cm/1000).toFixed(3)} m, w_peak = ${(2*Math.abs(ld.F)/(ld.x2-ld.x1)).toFixed(3)} N/mm`;
    if (ld.type === 'angled') { const Fy = ld.magnitude * Math.sin(ld.angle * Math.PI / 180); return `${(Math.abs(ld.magnitude)/1000).toFixed(2)} kN ∠${ld.angle}° (Fy=${(Fy/1000).toFixed(2)} kN) at ${(ld.x/1000).toFixed(3)} m`; }
    return '';
  }).join('; ') : 'No loads applied';

  html += section('System', `
    <div class="eq-note">L = ${Lm.toFixed(3)} m &nbsp;|&nbsp; Section: ${sec.name} &nbsp;|&nbsp; Material: ${material.name}</div>
    <div class="eq-note">Supports: ${supDescr}</div>
    <div class="eq-note">Loads: ${loadDescr}</div>
  `);

  // ---- 2. SECTION PROPERTIES ----
  html += section('Section Properties', `
    ${row('', kt(`A = ${fmt(sec.A, 1)} \\text{ mm}^2`))}
    ${row('', kt(`I_x = ${fmt(sec.Ix, 0)} \\text{ mm}^4`))}
    ${row('', kt(`S_x = \\frac{I_x}{c} = ${fmt(sec.Sx, 0)} \\text{ mm}^3`))}
    ${row('', kt(`c = ${fmt(sec.c, 1)} \\text{ mm}`))}
    ${row('', kt(`E = ${fmt(material.E, 0)} \\text{ MPa}`))}
    ${row('', kt(`EI = ${fmt(material.E, 0)} \\times ${fmt(sec.Ix, 0)} = ${fmt(EI, 0)} \\text{ N·mm}^2`))}
  `);

  // ---- 3. EQUILIBRIUM ----
  let eqHtml = '';
  if (determinacyType === 'determinate' && reactions.length === 2) {
    const [rA, rB] = reactions;
    const xA = rA.x / 1000, xB = rB.x / 1000;
    const span = xB - xA;

    eqHtml += `<div class="eq-note">Statically determinate — two equations, two unknowns</div>`;
    eqHtml += row('', kt(`\\sum F_y = 0 \\;\\Rightarrow\\; R_A + R_B + \\Sigma P = 0`));
    eqHtml += row('', kt(`\\sum M_A = 0 \\;\\Rightarrow\\; R_B \\cdot ${fmt(span, 3)}\\,\\text{m} + \\Sigma M_A = 0`));
    eqHtml += row('→', kt(`R_A = ${fmt(rA.Fy / 1000, 3)} \\text{ kN}`));
    eqHtml += row('→', kt(`R_B = ${fmt(rB.Fy / 1000, 3)} \\text{ kN}`));
    if (rA.Mz) eqHtml += row('', kt(`M_A = ${fmt(rA.Mz / 1e6, 3)} \\text{ kN·m}`));
  } else if (determinacyType === 'indeterminate') {
    eqHtml += `<div class="eq-note">Statically indeterminate — compatibility equation applied (δ = 0 at released support)</div>`;
    for (const r of reactions) {
      eqHtml += row('', kt(`R_y = ${fmt(r.Fy / 1000, 3)} \\text{ kN}`));
      if (r.Mz) eqHtml += row('', kt(`M_{fixed} = ${fmt(r.Mz / 1e6, 3)} \\text{ kN·m}`));
    }
  } else {
    eqHtml += `<div class="eq-note">Cantilever — equilibrium at fixed support</div>`;
    for (const r of reactions) {
      eqHtml += row('', kt(`R_y = ${fmt(r.Fy / 1000, 3)} \\text{ kN}`));
      if (r.Mz) eqHtml += row('', kt(`M_{fixed} = ${fmt(r.Mz / 1e6, 3)} \\text{ kN·m}`));
    }
  }
  html += section('Equilibrium', eqHtml);

  // ---- 4. SHEAR & MOMENT ----
  const Vmax = maxima.shear.value;
  const Mmax = maxima.moment.value;
  const xVm  = (maxima.shear.x / 1000).toFixed(3);
  const xMm  = (maxima.moment.x / 1000).toFixed(3);
  html += section('Shear Force & Bending Moment', `
    <div class="eq-note">Governing equations:</div>
    ${row('', kt(`\\frac{dV}{dx} = -w(x)`))}
    ${row('', kt(`\\frac{dM}{dx} = V(x)`))}
    ${row('', kt(`V_{max} = ${fmt(Vmax / 1000, 3)} \\text{ kN at } x = ${xVm} \\text{ m}`))}
    ${row('', kt(`M_{max} = ${fmt(Mmax / 1e6, 3)} \\text{ kN·m at } x = ${xMm} \\text{ m}`))}
  `);

  // ---- 5. BENDING STRESS ----
  const sigma = maxima.stress.value; // MPa
  html += section('Bending Stress', `
    ${row('', kt(`\\sigma = \\frac{M \\cdot c}{I_x} \\quad \\text{[Euler-Bernoulli flexure formula]}`))}
    ${row('', kt(`\\sigma_{max} = \\frac{${fmt(Math.abs(Mmax), 0)} \\times ${fmt(c, 1)}}{${fmt(sec.Ix, 0)}}`))}
    ${row('=', kt(`\\sigma_{max} = ${fmt(sigma, 2)} \\text{ MPa}`))}
    ${row('', kt(`F_y = ${fmt(material.Fy, 0)} \\text{ MPa}`))}
  `);

  // ---- 6. FACTOR OF SAFETY ----
  const FS = factorOfSafety;
  const fsColor = FS >= 2 ? 'var(--green)' : FS >= 1 ? 'var(--orange)' : 'var(--red)';
  html += section('Factor of Safety', `
    ${row('', kt(`FS = \\frac{F_y}{\\sigma_{max}} = \\frac{${fmt(material.Fy, 0)}}{${fmt(sigma, 2)}}`))}
    <div style="margin-top:4px">${row('=', `<span style="color:${fsColor};font-weight:700;font-size:13px">${kt(`FS = ${fmt(FS, 2)}`)}</span>`)}</div>
    <div class="eq-note">${FS >= 2 ? 'Adequate — FS ≥ 2.0' : FS >= 1.5 ? 'Marginal — FS 1.5–2.0' : FS >= 1 ? 'Warning — FS < 1.5' : 'OVERSTRESSED — FS < 1.0'}</div>
  `);

  // ---- 7. DEFLECTION ----
  const dmax = maxima.deflection.value; // mm
  const xDm  = (maxima.deflection.x / 1000).toFixed(3);
  html += section('Deflection', `
    ${row('', kt(`EI \\frac{d^2 y}{dx^2} = M(x)`))}
    <div class="eq-note">Boundary conditions applied at supports; integration performed numerically (n=500).</div>
    ${row('', kt(`EI = ${fmt(EI, 0)} \\text{ N·mm}^2`))}
    ${row('', kt(`\\delta_{max} = ${fmt(dmax, 3)} \\text{ mm at } x = ${xDm} \\text{ m}`))}
    <div class="eq-note">L/δ = ${Math.abs(dmax) > 1e-6 ? fmt(L / Math.abs(dmax), 0) : '∞'}</div>
  `);

  // ---- Closed-form check ----
  if (supports.length === 2 && supports.every(s => s.type !== 'fixed') && loads.length === 1) {
    const ld = loads[0];
    if (ld.type === 'point') {
      const a = ld.x, b2 = L - a;
      html += section('Closed-Form Check (Simple Span, Point Load)', `
        ${row('', kt(`\\delta_{mid} = \\frac{P L^3}{48EI} \\quad (\\text{midspan load})`))}
        ${row('', kt(`\\delta_{max} = \\frac{P a b}{6LEI}\\sqrt{a(a+2b)} \\quad (\\text{general position})`))}
      `);
    } else if (ld.type === 'udl' && ld.x1 < 1 && ld.x2 > L - 1) {
      const dCF = 5 * Math.abs(ld.w) * L ** 4 / (384 * EI);
      html += section('Closed-Form Check (Full UDL)', `
        ${row('', kt(`\\delta_{max} = \\frac{5wL^4}{384EI}`))}
        ${row('=', kt(`\\frac{5 \\times ${fmt(Math.abs(ld.w), 3)} \\times ${fmt(L, 0)}^4}{384 \\times ${fmt(EI, 0)}} = ${fmt(dCF, 3)} \\text{ mm}`))}
      `);
    }
  }

  el.innerHTML = html;
}
