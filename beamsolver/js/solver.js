// Beam solver — reactions, shear, moment, deflection
// Units: inches, lbs (kips internally where noted), ksi for stress
// Sign convention: downward loads negative, upward reactions positive,
//   sagging moment positive (tension on bottom face)

const N = 500; // number of integration segments

// Solve a 2×2 linear system [a,b;c,d]{x} = {e,f}
function solve2x2(a, b, c, d, e, f) {
  const det = a * d - b * c;
  return [(e * d - b * f) / det, (a * f - e * c) / det];
}

// Accumulate distributed load effect at position x
// Returns the net upward force from all loads to the LEFT of x (for shear sweep)
function shearContrib(loads, x) {
  let V = 0;
  for (const ld of loads) {
    if (ld.type === 'point') {
      if (x > ld.x) V += ld.magnitude; // downward = negative
    } else if (ld.type === 'udl') {
      if (x > ld.x1) {
        const xc = Math.min(x, ld.x2);
        V += ld.w * (xc - ld.x1); // w is force/length, downward = negative
      }
    } else if (ld.type === 'triangular') {
      // linearly varying from w1 at x1 to w2 at x2
      if (x > ld.x1) {
        const xc = Math.min(x, ld.x2);
        const t = (xc - ld.x1) / (ld.x2 - ld.x1);
        const wMid = ld.w1 + (ld.w2 - ld.w1) * t / 2;
        V += wMid * (xc - ld.x1);
      }
    } else if (ld.type === 'tent') {
      // Tent: triangular distribution, zero at x1 and x2, peak at x_peak.
      // Centroid of triangle = (x1 + x_peak + x2) / 3 = x_cm
      // → x_peak = 3*x_cm - x1 - x2
      if (x > ld.x1) {
        const xc = Math.min(x, ld.x2);
        const w_peak = ld.F * 2 / (ld.x2 - ld.x1); // signed (F<0 → w_peak<0 = downward)
        const x_peak = Math.max(ld.x1, Math.min(ld.x2, 3 * ld.x_cm - ld.x1 - ld.x2));
        if (xc <= x_peak) {
          // left ramp: 0 at x1 → w_peak at x_peak
          const slope = w_peak / (x_peak - ld.x1);
          V += 0.5 * slope * Math.pow(xc - ld.x1, 2);
        } else {
          // full left triangle + right ramp
          const leftArea = 0.5 * w_peak * (x_peak - ld.x1);
          V += leftArea;
          const slope = -w_peak / (ld.x2 - x_peak);
          const dx = xc - x_peak;
          V += w_peak * dx + 0.5 * slope * dx * dx;
        }
      }
    } else if (ld.type === 'angled') {
      // Only the vertical component (Fy) contributes to shear
      if (x > ld.x) {
        const Fy = ld.magnitude * Math.sin(ld.angle * Math.PI / 180);
        V += Fy;
      }
    }
    // moment loads don't contribute to shear
  }
  return V;
}

// Moment contribution at position x from all loads
function momentContrib(loads, x) {
  let M = 0;
  for (const ld of loads) {
    if (ld.type === 'point') {
      if (x > ld.x) M += ld.magnitude * (x - ld.x);
    } else if (ld.type === 'udl') {
      if (x > ld.x1) {
        const xc = Math.min(x, ld.x2);
        const len = xc - ld.x1;
        const arm = x - (ld.x1 + len / 2);
        M += ld.w * len * arm;
      }
    } else if (ld.type === 'triangular') {
      if (x > ld.x1) {
        const xc = Math.min(x, ld.x2);
        const len = xc - ld.x1;
        const totalLen = ld.x2 - ld.x1;
        const t = len / totalLen;
        const wAtXc = ld.w1 + (ld.w2 - ld.w1) * t;
        const resultant = 0.5 * (ld.w1 + wAtXc) * len;
        const denom = wAtXc + ld.w1;
        const centroidFromX1 = denom !== 0 ? len * (2 * wAtXc + ld.w1) / (3 * denom) : len / 2;
        M += resultant * (x - (ld.x1 + centroidFromX1));
      }
    } else if (ld.type === 'tent') {
      if (x > ld.x1) {
        const xc = Math.min(x, ld.x2);
        const w_peak = ld.F * 2 / (ld.x2 - ld.x1); // signed
        const x_peak = Math.max(ld.x1, Math.min(ld.x2, 3 * ld.x_cm - ld.x1 - ld.x2));
        if (xc <= x_peak) {
          const slope = w_peak / (x_peak - ld.x1);
          const resultant = 0.5 * slope * Math.pow(xc - ld.x1, 2);
          const centroid = ld.x1 + 2 / 3 * (xc - ld.x1);
          M += resultant * (x - centroid);
        } else {
          // Left triangle contribution (full)
          const leftR = 0.5 * w_peak * (x_peak - ld.x1);
          const leftC = ld.x1 + 2 / 3 * (x_peak - ld.x1);
          M += leftR * (x - leftC);
          // Right ramp contribution (x_peak to xc)
          const slope = -w_peak / (ld.x2 - x_peak);
          const dx = xc - x_peak;
          const wAtXc2 = w_peak + slope * dx;
          const rightR = 0.5 * (w_peak + wAtXc2) * dx;
          const denom2 = w_peak + wAtXc2;
          const rightCentFromXpeak = denom2 !== 0 ? dx * (2 * wAtXc2 + w_peak) / (3 * denom2) : dx / 2;
          M += rightR * (x - (x_peak + rightCentFromXpeak));
        }
      }
    } else if (ld.type === 'angled') {
      if (x > ld.x) {
        const Fy = ld.magnitude * Math.sin(ld.angle * Math.PI / 180);
        M += Fy * (x - ld.x);
      }
    } else if (ld.type === 'moment') {
      if (x > ld.x) M += ld.magnitude;
    }
  }
  return M;
}

// Total external load for ΣFy equation
export function totalVerticalLoad(loads) {
  let total = 0;
  for (const ld of loads) {
    if (ld.type === 'point') {
      total += ld.magnitude;
    } else if (ld.type === 'udl') {
      total += ld.w * (ld.x2 - ld.x1);
    } else if (ld.type === 'triangular') {
      total += 0.5 * (ld.w1 + ld.w2) * (ld.x2 - ld.x1);
    } else if (ld.type === 'tent') {
      total += ld.F; // F is the total resultant (negative = downward)
    } else if (ld.type === 'angled') {
      total += ld.magnitude * Math.sin(ld.angle * Math.PI / 180);
    }
  }
  return total;
}

// Total moment of all loads about a point x0
export function totalMomentAbout(loads, x0) {
  let M = 0;
  for (const ld of loads) {
    if (ld.type === 'point') {
      M += ld.magnitude * (ld.x - x0);
    } else if (ld.type === 'udl') {
      const len = ld.x2 - ld.x1;
      const centroid = (ld.x1 + ld.x2) / 2;
      M += ld.w * len * (centroid - x0);
    } else if (ld.type === 'triangular') {
      const len = ld.x2 - ld.x1;
      const resultant = 0.5 * (ld.w1 + ld.w2) * len;
      const denom = ld.w1 + ld.w2;
      const centroid = denom !== 0
        ? ld.x1 + len * (ld.w1 + 2 * ld.w2) / (3 * denom)
        : ld.x1 + len / 2;
      M += resultant * (centroid - x0);
    } else if (ld.type === 'tent') {
      // Resultant acts at x_cm (by definition of the tent shape)
      M += ld.F * (ld.x_cm - x0);
    } else if (ld.type === 'angled') {
      // Only vertical component creates moment (horizontal component ignored at beam height)
      const Fy = ld.magnitude * Math.sin(ld.angle * Math.PI / 180);
      M += Fy * (ld.x - x0);
    } else if (ld.type === 'moment') {
      M += ld.magnitude;
    }
  }
  return M;
}

// ---- DETERMINACY CHECK ----
// Returns { type: 'determinate'|'indeterminate'|'mechanism'|'unsolvable', dof }
export function checkDeterminacy(supports) {
  let dof = 0;
  for (const s of supports) {
    if (s.type === 'pin')    dof += 2; // Fy + Fx
    if (s.type === 'roller') dof += 1; // Fy only
    if (s.type === 'fixed')  dof += 3; // Fy + Fx + M
  }
  // For transverse loading only: effective vertical DOF
  let vertDof = 0;
  for (const s of supports) {
    if (s.type === 'pin')    vertDof += 1;
    if (s.type === 'roller') vertDof += 1;
    if (s.type === 'fixed')  vertDof += 2; // Fy + M
  }
  if (vertDof < 2) return { type: 'mechanism', vertDof };
  if (vertDof === 2) return { type: 'determinate', vertDof };
  return { type: 'indeterminate', vertDof };
}

// ---- REACTION SOLVERS ----

// Simple beam: one pin + one roller (or two rollers with moment equilibrium)
// Returns reactions array [{ x, Fy, label }]
function solveDeterminate(supports, loads) {
  // Find the two vertical-reaction supports
  const vert = supports.filter(s => s.type === 'pin' || s.type === 'roller');
  vert.sort((a, b) => a.x - b.x);

  if (vert.length !== 2) {
    // Fallback for single pin+fixed or similar — handled in indeterminate
    return null;
  }

  const [sA, sB] = vert;
  // ΣM about A = 0 → RB*(xB-xA) + ΣM_loads_about_A = 0
  const Mloads = totalMomentAbout(loads, sA.x);
  const span = sB.x - sA.x;
  if (Math.abs(span) < 1e-9) return null;
  const Rb = -Mloads / span;
  const totalV = totalVerticalLoad(loads);
  const Ra = -totalV - Rb;

  return [
    { x: sA.x, Fy: Ra, label: `R_${sA.id || 'A'}` },
    { x: sB.x, Fy: Rb, label: `R_${sB.id || 'B'}` },
  ];
}

// Propped cantilever: fixed at one end, roller/pin at other
// Uses compatibility: slope at roller = 0 (conjugate beam / superposition)
function solveProppedCantilever(supports, loads, L, EI) {
  // Find fixed and roller/pin
  const fixed = supports.find(s => s.type === 'fixed');
  const prop  = supports.find(s => s.type === 'roller' || s.type === 'pin');
  if (!fixed || !prop) return null;

  // Use 500-point numerical integration
  // Compatibility: deflection at prop = 0
  // Release the prop reaction Rp, treat as unknown, solve iteratively via unit load method
  // δ_due_to_Rp * Rp = -δ_due_to_loads (deflection at prop from loads alone)
  const n = N;
  const dx = L / n;

  // Helper: compute deflection array for a given force set using double integration
  function deflections(reactions, extraLoads) {
    const allLoads = [...extraLoads];
    for (const r of reactions) {
      allLoads.push({ type: 'point', x: r.x, magnitude: r.Fy });
    }
    // Build moment array
    const M = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const x = i * dx;
      M[i] = momentContrib(allLoads, x);
    }
    // Add fixed-end moment contribution (reaction moment at fixed end)
    // For now, integrate from fixed end with zero slope BC
    const fixedX = fixed.x;
    const isLeftFixed = fixedX < L / 2;

    // EI y'' = M(x)  → integrate twice
    // If fixed at left (x=0): y(0)=0, y'(0)=0
    // If fixed at right (x=L): y(L)=0, y'(L)=0
    const EIy_prime = new Float64Array(n + 1);
    const EIy = new Float64Array(n + 1);

    if (isLeftFixed) {
      for (let i = 1; i <= n; i++) {
        EIy_prime[i] = EIy_prime[i - 1] + (M[i - 1] + M[i]) / 2 * dx;
        EIy[i] = EIy[i - 1] + (EIy_prime[i - 1] + EIy_prime[i]) / 2 * dx;
      }
    } else {
      // Integrate from right
      for (let i = n - 1; i >= 0; i--) {
        EIy_prime[i] = EIy_prime[i + 1] - (M[i] + M[i + 1]) / 2 * dx;
        EIy[i] = EIy[i + 1] - (EIy_prime[i] + EIy_prime[i + 1]) / 2 * dx;
      }
    }
    return EIy; // divided by EI
  }

  const propIdx = Math.round((prop.x / L) * n);

  // δ_L = deflection at prop due to applied loads only (no prop reaction, no fixed moment)
  const EIy_loads = deflections([], loads);
  const deltaL = EIy_loads[propIdx];

  // δ_unit = deflection at prop due to unit upward force at prop
  const EIy_unit = deflections([{ x: prop.x, Fy: 1 }], []);
  const deltaUnit = EIy_unit[propIdx];

  if (Math.abs(deltaUnit) < 1e-12) return null;
  const Rp = -deltaL / deltaUnit;

  // Now solve for fixed reactions using equilibrium
  const Vtotal = totalVerticalLoad(loads);
  const Rf = -Vtotal - Rp;
  const Mf_loads = totalMomentAbout(loads, fixed.x);
  const Mf = -(Mf_loads + Rp * (prop.x - fixed.x));

  return [
    { x: fixed.x, Fy: Rf, Mz: Mf, label: 'R_fixed' },
    { x: prop.x,  Fy: Rp, Mz: 0,  label: 'R_prop'  },
  ];
}

// Fixed-fixed beam: two fixed ends
function solveFixedFixed(supports, loads, L, EI) {
  const fixedSupports = supports.filter(s => s.type === 'fixed');
  if (fixedSupports.length !== 2) return null;
  fixedSupports.sort((a, b) => a.x - b.x);
  const [sfA, sfB] = fixedSupports;

  const n = N;
  const dx = L / n;

  // Release both end moments MA and MB as unknowns
  // Compatibility: slope at A = 0, slope at B = 0
  // Use unit load method

  function computeSlopes(reactions, extraLoads) {
    const allLoads = [...extraLoads];
    for (const r of reactions) {
      if (r.Fy) allLoads.push({ type: 'point', x: r.x, magnitude: r.Fy });
      if (r.Mz) allLoads.push({ type: 'moment', x: r.x, magnitude: r.Mz });
    }
    const M = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const x = i * dx;
      M[i] = momentContrib(allLoads, x);
    }
    // Integrate from left with y(0)=0, find slope and deflection
    const slope = new Float64Array(n + 1);
    const defl = new Float64Array(n + 1);
    for (let i = 1; i <= n; i++) {
      slope[i] = slope[i - 1] + (M[i - 1] + M[i]) / 2 * dx;
      defl[i]  = defl[i - 1]  + (slope[i - 1] + slope[i]) / 2 * dx;
    }
    return { slope, defl };
  }

  // Reactions for simply-supported case as base
  const Mloads = totalMomentAbout(loads, sfA.x);
  const span = sfB.x - sfA.x;
  const Rb0 = -Mloads / span;
  const Ra0 = -totalVerticalLoad(loads) - Rb0;
  const baseReactions = [{ x: sfA.x, Fy: Ra0 }, { x: sfB.x, Fy: Rb0 }];

  // Base slopes at A and B
  const base = computeSlopes(baseReactions, loads);
  const thetaA0 = base.slope[0];
  const thetaB0 = base.slope[n];
  const deflB0  = base.defl[n];

  // Unit MA=1 at left
  const uMA = computeSlopes([{ x: sfA.x, Fy: 0, Mz: 1 }], []);
  const thetaA_MA = uMA.slope[0];
  const thetaB_MA = uMA.slope[n];
  const deflB_MA  = uMA.defl[n];

  // Unit MB=1 at right
  const uMB = computeSlopes([{ x: sfB.x, Fy: 0, Mz: 1 }], []);
  const thetaA_MB = uMB.slope[0];
  const thetaB_MB = uMB.slope[n];
  const deflB_MB  = uMB.defl[n];

  // Solve: [thetaA_MA, thetaA_MB; thetaB_MA, thetaB_MB] * [MA; MB] = [-thetaA0; -thetaB0]
  const [MA, MB] = solve2x2(
    thetaA_MA, thetaA_MB,
    thetaB_MA, thetaB_MB,
    -thetaA0, -thetaB0
  );

  // Recalculate reactions with MA, MB
  const MloadsWithMoments = totalMomentAbout([...loads, { type: 'moment', x: sfA.x, magnitude: MA }, { type: 'moment', x: sfB.x, magnitude: MB }], sfA.x);
  const Rb = -MloadsWithMoments / span;
  const Ra = -totalVerticalLoad(loads) - Rb;

  return [
    { x: sfA.x, Fy: Ra, Mz: MA, label: 'R_A' },
    { x: sfB.x, Fy: Rb, Mz: MB, label: 'R_B' },
  ];
}

// ---- ERROR HELPERS ----
function err(code, message, suggestion = '') {
  return { error: { code, message, suggestion }, reactions: null };
}

function warn(code, message, suggestion = '') {
  return { code, message, suggestion };
}

// ---- MAIN SOLVE FUNCTION ----
// Always returns an object. Check .error for failure.
export function solve(state) {
  const { beam, supports, loads } = state;
  const { length: L, section, material } = beam;

  // ---- Pre-flight checks ----
  if (L <= 0 || isNaN(L))
    return err('ZERO_LENGTH', 'Beam length must be greater than zero.', 'Set a positive beam length above.');

  if (!section || !section.Ix)
    return err('NO_SECTION', 'No cross-section selected.', 'Choose a section type and set its dimensions on the left.');

  if (section.Ix <= 0 || section.A <= 0)
    return err('INVALID_SECTION', 'Cross-section has zero or negative moment of inertia.', 'Check your section dimensions — all values must be positive.');

  if (!material || !material.E || !material.Fy)
    return err('NO_MATERIAL', 'No material selected.', 'Choose a material from the left panel.');

  if (material.E <= 0 || material.Fy <= 0)
    return err('INVALID_MATERIAL', 'Material has invalid properties (E or Fy ≤ 0).', 'Edit your custom material values.');

  if (supports.length === 0)
    return err('NO_SUPPORTS', 'No supports added — beam is a free body.', 'Add at least a Pin + Roller (simple span) or a Fixed support (cantilever).');

  // Check for supports outside beam
  const outsideSupports = supports.filter(s => s.x < 0 || s.x > L);
  if (outsideSupports.length > 0)
    return err('SUPPORT_OUTSIDE', `${outsideSupports.length} support(s) are outside the beam length.`, 'Drag them back onto the beam, or increase the beam length.');

  // ---- Determinacy analysis ----
  const det = checkDeterminacy(supports);

  // Mechanism: not enough constraints
  if (det.type === 'mechanism') {
    // Exception: single fixed support = valid cantilever
    const fixed = supports.find(s => s.type === 'fixed');
    if (!fixed || supports.length > 1) {
      const vertDof = det.vertDof;
      if (vertDof === 0)
        return err('MECHANISM', 'Unstable system — no vertical support reactions.', 'Add a Pin, Roller, or Fixed support.');
      if (vertDof === 1)
        return err('MECHANISM', 'Unstable system — single roller cannot resist rotation.', 'Add a second support or replace with a Pin support.');
    }
  }

  // Co-located supports check (span = 0 → singular equilibrium)
  const vertSupports = supports.filter(s => s.type !== 'fixed');
  if (vertSupports.length >= 2) {
    const sorted = [...vertSupports].sort((a, b) => a.x - b.x);
    if (Math.abs(sorted[sorted.length - 1].x - sorted[0].x) < 1e-6)
      return err('ZERO_SPAN', 'All supports are at the same location — beam cannot resist rotation.', 'Move supports apart or replace one with a Fixed support.');
  }

  // EI in N·mm²
  const EI = material.E * section.Ix;

  let reactions = null;
  let determinacyType = det.type;
  const warnings = [];

  if (det.type === 'determinate') {
    reactions = solveDeterminate(supports, loads);
    if (!reactions)
      return err('SOLVER_FAILED', 'Could not solve equilibrium equations for this support configuration.', 'Try Pin + Roller for a simple span.');

  } else if (det.type === 'indeterminate') {
    const nFixed = supports.filter(s => s.type === 'fixed').length;
    const nFree  = supports.filter(s => s.type !== 'fixed').length;
    const degree = det.vertDof - 2;

    if (nFixed === 1 && nFree === 1) {
      reactions = solveProppedCantilever(supports, loads, L, EI);
    } else if (nFixed === 2 && nFree === 0) {
      reactions = solveFixedFixed(supports, loads, L, EI);
    } else if (nFixed === 1 && nFree === 0) {
      // Cantilever — treated as determinate
      const fixed = supports.find(s => s.type === 'fixed');
      const Vtotal = totalVerticalLoad(loads);
      const Mloads = totalMomentAbout(loads, fixed.x);
      reactions = [{ x: fixed.x, Fy: -Vtotal, Mz: -Mloads, label: 'R_fixed' }];
      determinacyType = 'determinate';
    } else {
      // Unsupported indeterminate config (e.g. 3+ pin/roller supports)
      return err(
        'UNSUPPORTED_INDETERMINATE',
        `Statically indeterminate (degree ${degree}) — this configuration is not yet supported.`,
        'Supported configurations: Pin+Roller · Cantilever (Fixed) · Propped cantilever (Fixed+Roller/Pin) · Fixed-Fixed. Simplify your support layout.'
      );
    }

    if (!reactions)
      return err('SOLVER_FAILED', 'Compatibility equations could not be solved for this configuration.', 'Check that supports are not co-located.');

  } else if (det.type === 'mechanism') {
    // Must be the cantilever single-fixed case (passed the check above)
    const fixed = supports.find(s => s.type === 'fixed');
    const Vtotal = totalVerticalLoad(loads);
    const Mloads = totalMomentAbout(loads, fixed.x);
    reactions = [{ x: fixed.x, Fy: -Vtotal, Mz: -Mloads, label: 'R_fixed' }];
    determinacyType = 'determinate';
  }

  if (!reactions)
    return err('SOLVER_FAILED', 'Solver returned no reactions.', 'Check your support configuration.');

  // ---- HORIZONTAL REACTION from angled loads ----
  // Assign net horizontal reaction to the first pin or fixed support
  const totalFxLoads = loads
    .filter(ld => ld.type === 'angled')
    .reduce((s, ld) => s + ld.magnitude * Math.cos(ld.angle * Math.PI / 180), 0);
  if (Math.abs(totalFxLoads) > 0.001) {
    const hSupport = reactions.find(r => {
      const sup = supports.find(s => Math.abs(s.x - r.x) < 1e-6);
      return sup && (sup.type === 'pin' || sup.type === 'fixed');
    });
    if (hSupport) hSupport.Fx = -totalFxLoads;
  }

  // ---- BUILD DIAGRAMS ----
  const n = N;
  const dx = L / n;
  const xArr      = new Float64Array(n + 1);
  const shearArr  = new Float64Array(n + 1);
  const momentArr = new Float64Array(n + 1);
  const deflArr   = new Float64Array(n + 1);

  // Combine reactions and loads into a unified load set
  const allLoads = [...loads];
  for (const r of reactions) {
    allLoads.push({ type: 'point', x: r.x, magnitude: r.Fy });
    if (r.Mz) allLoads.push({ type: 'moment', x: r.x, magnitude: r.Mz });
  }

  for (let i = 0; i <= n; i++) {
    const x = i * dx;
    xArr[i] = x;
    shearArr[i]  = shearContrib(allLoads, x + 1e-9);  // just past x for discontinuities
    momentArr[i] = momentContrib(allLoads, x + 1e-9);
  }

  // ---- DEFLECTION ----
  // Find boundary conditions: y=0 at pin/roller supports, y=0 and y'=0 at fixed
  const pinRollerSupports = supports.filter(s => s.type === 'pin' || s.type === 'roller');
  const fixedSupports = supports.filter(s => s.type === 'fixed');

  // EI*y'' = M(x)  → integrate twice: EI*y = ∫∫M dx² + C1*x + C2
  // Build EIy_base = ∫∫M dx² (with C1=C2=0)
  const EIyPrimeBase = new Float64Array(n + 1);
  const EIyBase      = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) {
    EIyPrimeBase[i] = EIyPrimeBase[i - 1] + (momentArr[i - 1] + momentArr[i]) / 2 * dx;
    EIyBase[i]      = EIyBase[i - 1]      + (EIyPrimeBase[i - 1] + EIyPrimeBase[i]) / 2 * dx;
  }

  // Apply BCs to find C1 and C2
  let C1 = 0, C2 = 0;

  if (fixedSupports.length > 0) {
    const f = fixedSupports[0];
    const fi = Math.round(f.x / L * n);
    // At fixed support: y=0 → EIyBase[fi] + C1*(fi*dx) + C2 = 0
    //                   y'=0 → EIyPrimeBase[fi] + C1 = 0 → C1 = -EIyPrimeBase[fi]
    C1 = -EIyPrimeBase[fi];
    C2 = -(EIyBase[fi] + C1 * fi * dx);
  } else if (pinRollerSupports.length >= 2) {
    // Two BCs: y=0 at both support positions
    const s1 = pinRollerSupports[0];
    const s2 = pinRollerSupports[pinRollerSupports.length - 1];
    const i1 = Math.round(s1.x / L * n);
    const i2 = Math.round(s2.x / L * n);
    // EIyBase[i1] + C1*(i1*dx) + C2 = 0
    // EIyBase[i2] + C1*(i2*dx) + C2 = 0
    const x1 = i1 * dx, x2 = i2 * dx;
    if (Math.abs(x2 - x1) > 1e-9) {
      C1 = -(EIyBase[i2] - EIyBase[i1]) / (x2 - x1);
      C2 = -(EIyBase[i1] + C1 * x1);
    }
  } else if (pinRollerSupports.length === 1) {
    const s = pinRollerSupports[0];
    const si = Math.round(s.x / L * n);
    C2 = -(EIyBase[si] + C1 * si * dx);
  }

  for (let i = 0; i <= n; i++) {
    const x = i * dx;
    deflArr[i] = (EIyBase[i] + C1 * x + C2) / EI;
  }

  // ---- MAXIMA ----
  let maxShear = 0, maxShearX = 0;
  let maxMoment = 0, maxMomentX = 0;
  let maxDefl = 0, maxDeflX = 0;

  for (let i = 0; i <= n; i++) {
    if (Math.abs(shearArr[i]) > Math.abs(maxShear)) { maxShear = shearArr[i]; maxShearX = xArr[i]; }
    if (Math.abs(momentArr[i]) > Math.abs(maxMoment)) { maxMoment = momentArr[i]; maxMomentX = xArr[i]; }
    if (Math.abs(deflArr[i]) > Math.abs(maxDefl)) { maxDefl = deflArr[i]; maxDeflX = xArr[i]; }
  }

  const c = section.c;  // distance to extreme fiber (mm) — set by computeSection
  const maxStress = Math.abs(maxMoment) * c / section.Ix; // N·mm * mm / mm⁴ = N/mm² = MPa
  const factorOfSafety = (maxStress > 0) ? material.Fy / maxStress : Infinity;

  // ---- Numerical sanity checks ----
  const allFinite = arr => Array.from(arr).every(v => isFinite(v) && !isNaN(v));
  if (!allFinite(shearArr) || !allFinite(momentArr))
    return err('NUMERICAL_ERROR', 'Solver produced non-finite shear or moment values.', 'Check for zero-length beam or degenerate geometry.');
  if (!allFinite(deflArr))
    return err('NUMERICAL_ERROR', 'Deflection calculation produced non-finite values (EI may be near zero).', 'Check section dimensions and material E value.');

  // Check equilibrium residual: sum of all vertical forces should be ~0
  const totalFy = reactions.reduce((s, r) => s + r.Fy, 0) + totalVerticalLoad(loads);
  if (Math.abs(totalFy) > 1e-3 * (Math.abs(maxShear) + 1))
    warnings.push(warn('EQUILIBRIUM_RESIDUAL',
      `Equilibrium residual ΣFy = ${totalFy.toExponential(2)} N (should be ~0).`,
      'Results may be inaccurate. Check support configuration.'));

  // Warn if loads are outside beam
  const loadsOutside = loads.filter(ld => {
    if (ld.type === 'point' || ld.type === 'moment' || ld.type === 'angled') return ld.x < 0 || ld.x > L;
    if (ld.type === 'tent') return ld.x2 < 0 || ld.x1 > L;
    return ld.x2 < 0 || ld.x1 > L;
  });
  if (loadsOutside.length > 0)
    warnings.push(warn('LOAD_OUTSIDE',
      `${loadsOutside.length} load(s) are outside the beam span.`,
      'Loads outside the beam have no effect. Move them onto the beam.'));

  return {
    error: null,
    warnings,
    reactions,
    determinacyType,
    diagrams: { x: xArr, shear: shearArr, moment: momentArr, deflection: deflArr },
    maxima: {
      shear:      { value: maxShear,   x: maxShearX   },
      moment:     { value: maxMoment,  x: maxMomentX  },
      stress:     { value: maxStress,  x: maxMomentX  },
      deflection: { value: maxDefl,    x: maxDeflX    },
    },
    factorOfSafety,
    EI,
    c,
  };
}
