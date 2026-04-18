import { totalVerticalLoad, totalMomentAbout } from './solver.js?v=16';

export function runChecks(state, result) {
  if (!result || result.error) return { items: [], passed: 0, failed: 0, warnings: 0 };

  const { beam, supports, loads } = state;
  const { reactions, diagrams, maxima, factorOfSafety } = result;
  const { x: xArr, shear, moment, deflection } = diagrams;
  const n = xArr.length;
  const L = beam.length;

  const items = [];

  function check(id, label, formula, value, expected, pass, warn = false) {
    const status = pass ? 'pass' : warn ? 'warn' : 'fail';
    items.push({ id, label, formula, value, expected, status });
  }

  // --- Build combined load list (reactions as point loads) ---
  const allLoads = [...loads];
  for (const r of reactions) {
    allLoads.push({ type: 'point', x: r.x, magnitude: r.Fy });
    if (r.Mz) allLoads.push({ type: 'moment', x: r.x, magnitude: r.Mz });
  }

  const scale = Math.max(Math.abs(maxima.shear.value), 1);
  const tol = 0.001 * scale;

  // 1. ΣFy = 0
  const sumFy = totalVerticalLoad(allLoads);
  check('sum-fy', 'ΣFy = 0', 'Sum of all vertical forces including reactions',
    sumFy, 0, Math.abs(sumFy) < tol);

  // 2. ΣM = 0 (about left end)
  const sumM = totalMomentAbout(allLoads, 0);
  const mScale = Math.max(Math.abs(maxima.moment.value), 1);
  check('sum-m', 'ΣM = 0 (about x=0)', 'Sum of all moments about left end',
    sumM, 0, Math.abs(sumM) < 0.001 * mScale);

  // 3. Deflection at supports = 0
  for (const s of supports) {
    if (s.type === 'fixed' || s.type === 'pin' || s.type === 'roller') {
      const idx = Math.round(s.x / L * (n - 1));
      const d = deflection[idx];
      const deflTol = Math.max(0.001 * Math.abs(maxima.deflection.value), 1e-6);
      check(`defl-support-${s.id}`, `δ = 0 at ${s.type} (x=${s.x}mm)`,
        'Deflection at support must be zero',
        d, 0, Math.abs(d) < deflTol);
    }
  }

  // 4. Moment at free ends = 0
  const hasFixedLeft  = supports.some(s => s.type === 'fixed' && s.x < 1);
  const hasFixedRight = supports.some(s => s.type === 'fixed' && s.x > L - 1);
  const hasAppliedMomentLeft  = loads.some(ld => ld.type === 'moment' && ld.x < 1);
  const hasAppliedMomentRight = loads.some(ld => ld.type === 'moment' && ld.x > L - 1);
  const mTol = Math.max(0.001 * Math.abs(maxima.moment.value), 1e-3);
  if (!hasFixedLeft && !hasAppliedMomentLeft) {
    check('moment-left', 'M = 0 at left end (x=0)', 'Free end has no moment',
      moment[0], 0, Math.abs(moment[0]) < mTol);
  }
  if (!hasFixedRight && !hasAppliedMomentRight) {
    check('moment-right', `M = 0 at right end (x=${L}mm)`, 'Free end has no moment',
      moment[n-1], 0, Math.abs(moment[n-1]) < mTol);
  }

  // 5. SFD area ≈ ΔM (integral check)
  let sfdArea = 0;
  for (let i = 1; i < n; i++) {
    sfdArea += (shear[i-1] + shear[i]) / 2 * (xArr[i] - xArr[i-1]);
  }
  const deltaM = moment[n-1] - moment[0];
  const intErr = Math.abs(sfdArea - deltaM);
  check('sfd-integral', '∫V dx = ΔM (integral check)',
    'Area of SFD equals net change in BMD',
    sfdArea, deltaM, intErr < 0.01 * Math.max(mScale, 1));

  // 6. Factor of safety
  const fs = factorOfSafety;
  if (isFinite(fs) && fs > 0) {
    check('fos', `Factor of Safety (FS = ${fs.toFixed(2)})`,
      'FS = Fy / σ_max ≥ 1.5 recommended',
      fs, '≥ 1.5',
      fs >= 1.5,
      fs >= 1.0 && fs < 1.5  // warn condition
    );
  }

  // 7. Slenderness ratio
  if (beam.section && beam.section.Ix && beam.section.A) {
    const r_gyr = Math.sqrt(beam.section.Ix / beam.section.A);
    const slender = L / r_gyr;
    check('slenderness', `Slenderness L/r = ${slender.toFixed(1)}`,
      'L/r = beam length / radius of gyration; < 120 preferred',
      slender, '< 120',
      slender < 120,
      slender >= 120 && slender < 200
    );
  }

  const passed   = items.filter(i => i.status === 'pass').length;
  const failed   = items.filter(i => i.status === 'fail').length;
  const warnings = items.filter(i => i.status === 'warn').length;
  return { items, passed, failed, warnings };
}

export function renderChecksPanel(checksResult) {
  if (!checksResult || checksResult.items.length === 0) {
    return '<p class="checks-empty">Solve the beam to see sanity checks.</p>';
  }
  const { items, passed, failed, warnings } = checksResult;
  const summaryColor = failed > 0 ? 'var(--red)' : warnings > 0 ? '#f9d94e' : 'var(--green)';
  const summaryIcon  = failed > 0 ? '✗' : warnings > 0 ? '⚠' : '✓';

  const rows = items.map(item => {
    const badge = item.status === 'pass'
      ? '<span class="check-badge pass">✓</span>'
      : item.status === 'warn'
        ? '<span class="check-badge warn">⚠</span>'
        : '<span class="check-badge fail">✗</span>';
    const valFmt = typeof item.value === 'number'
      ? (Math.abs(item.value) < 0.001 ? item.value.toExponential(2) : item.value.toFixed(4))
      : item.value;
    return `<div class="check-item" data-tooltip="${item.formula}">
      ${badge}
      <span class="check-label">${item.label}</span>
      <span class="check-value">${valFmt}</span>
    </div>`;
  }).join('');

  return `
    <div class="checks-summary" style="color:${summaryColor}">
      ${summaryIcon} ${passed} passed · ${warnings} warnings · ${failed} failed
    </div>
    <div class="checks-list">${rows}</div>
  `;
}
