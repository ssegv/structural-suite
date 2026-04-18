// Frame solver — Direct Stiffness Method, Euler-Bernoulli beams
// Distributed/point/moment loads on beams via work-equivalent nodal forces
// Units: mm, N, N·mm

// ——— 5-point Gauss-Legendre quadrature ———
const GP = [
  [-0.9061798459, 0.2369268851],
  [-0.5384693101, 0.4786286705],
  [ 0.0000000000, 0.5688888889],
  [ 0.5384693101, 0.4786286705],
  [ 0.9061798459, 0.2369268851],
];
function gauss(f, a, b) {
  const m = (a+b)/2, h = (b-a)/2;
  return h * GP.reduce((s,[xi,w]) => s + w*f(m + h*xi), 0);
}

// ——— Hermitian shape functions (ξ = x/L, 0 ≤ ξ ≤ 1) ———
// Map [v_i, θ_i, v_j, θ_j] → transverse deflection v(x)
function H1(xi)    { return 1 - 3*xi*xi + 2*xi*xi*xi; }
function H2(xi, L) { return L * xi * (1-xi) * (1-xi); }
function H3(xi)    { return 3*xi*xi - 2*xi*xi*xi; }
function H4(xi, L) { return L * xi*xi * (xi - 1); }
// Derivatives dH/dx (for moment virtual-work integrals)
function dH1dx(xi, L) { return (-6*xi + 6*xi*xi) / L; }
function dH2dx(xi)    { return 1 - 4*xi + 3*xi*xi; }
function dH3dx(xi, L) { return (6*xi - 6*xi*xi) / L; }
function dH4dx(xi)    { return 3*xi*xi - 2*xi; }

// ——— Work-equivalent nodal forces (LOCAL frame) from beam loads ———
// c, s = cos/sin of beam angle from global x-axis
// Returns fef[6] = [N_i, V_i, M_i, N_j, V_j, M_j] in local frame
function beamEquivLoad(beam, L, c, s) {
  const fef = new Array(6).fill(0);
  for (const ld of (beam.loads || [])) {

    if (ld.type === 'udl') {
      // w = N/mm in global -y direction (gravity, positive = downward)
      // x1, x2 = local beam coords in mm (default: 0 to L = full span)
      const w  = ld.w  || 0;
      const a  = ld.x1 != null ? ld.x1 : 0;
      const b  = ld.x2 != null ? ld.x2 : L;
      if (Math.abs(b - a) < 1e-9 || Math.abs(w) < 1e-12) continue;
      // Global (0, -w) per mm → local: axial = -w·s, transverse = -w·c
      const fxl = -w * s;
      const fyl = -w * c;
      if (Math.abs(fxl) > 1e-14) {
        fef[0] += gauss(x => fxl * (1 - x/L), a, b);
        fef[3] += gauss(x => fxl * (x/L),     a, b);
      }
      if (Math.abs(fyl) > 1e-14) {
        fef[1] += gauss(x => fyl * H1(x/L),    a, b);
        fef[2] += gauss(x => fyl * H2(x/L, L), a, b);
        fef[4] += gauss(x => fyl * H3(x/L),    a, b);
        fef[5] += gauss(x => fyl * H4(x/L, L), a, b);
      }

    } else if (ld.type === 'point') {
      // Fx, Fy in global frame (N), pos = 0..1 parametric position
      const Fx = ld.Fx || 0, Fy = ld.Fy || 0;
      const xp = (ld.pos != null ? ld.pos : 0.5) * L;
      const xi = xp / L;
      // Convert to local frame
      const fxl = Fx*c + Fy*s;
      const fyl = -Fx*s + Fy*c;
      fef[0] += fxl * (1 - xi);
      fef[3] += fxl * xi;
      fef[1] += fyl * H1(xi);
      fef[2] += fyl * H2(xi, L);
      fef[4] += fyl * H3(xi);
      fef[5] += fyl * H4(xi, L);

    } else if (ld.type === 'moment') {
      // M in N·mm (CCW positive), pos = 0..1
      const M  = ld.M || 0;
      const xp = (ld.pos != null ? ld.pos : 0.5) * L;
      const xi = xp / L;
      fef[1] += M * dH1dx(xi, L);
      fef[2] += M * dH2dx(xi);
      fef[4] += M * dH3dx(xi, L);
      fef[5] += M * dH4dx(xi);
    }
  }
  return fef;
}

// ——— Main solver ———
// Loads are stored in beams[].loads — no separate loads array
export function solve(nodes, beams, supports) {
  if (!nodes.length || !beams.length) return { error: 'Add nodes and beams first' };
  if (!supports.length)               return { error: 'Add at least one support' };
  const hasLoads = beams.some(b => b.loads && b.loads.length);
  if (!hasLoads)                      return { error: 'Add at least one load to a beam' };

  const nNodes  = nodes.length;
  const nodeIdx = new Map(nodes.map((n, i) => [n.id, i]));

  // ——— Assign DOFs (3 per node + private θ for hinge ends) ———
  let nDof = 3 * nNodes;
  const beamDofMap = [];
  for (const beam of beams) {
    const i = nodeIdx.get(beam.startNodeId);
    const j = nodeIdx.get(beam.endNodeId);
    if (i === undefined || j === undefined) { beamDofMap.push(null); continue; }
    const di_theta = beam.startConn === 'hinge' ? nDof++ : 3*i + 2;
    const dj_theta = beam.endConn   === 'hinge' ? nDof++ : 3*j + 2;
    beamDofMap.push([3*i, 3*i+1, di_theta, 3*j, 3*j+1, dj_theta]);
  }

  // Fix dangling node-θ DOFs (nodes where ALL beams are hinged)
  const referencedTheta = new Set();
  for (let b = 0; b < beams.length; b++) {
    const beam = beams[b];
    const i = nodeIdx.get(beam.startNodeId);
    const j = nodeIdx.get(beam.endNodeId);
    if (i === undefined || j === undefined) continue;
    if (beam.startConn !== 'hinge') referencedTheta.add(3*i + 2);
    if (beam.endConn   !== 'hinge') referencedTheta.add(3*j + 2);
  }
  const fixed = new Set();
  for (let i = 0; i < nNodes; i++)
    if (!referencedTheta.has(3*i + 2)) fixed.add(3*i + 2);

  // Support constraints
  for (const sup of supports) {
    const i = nodeIdx.get(sup.nodeId);
    if (i === undefined) continue;
    if (sup.type === 'pin') {
      fixed.add(3*i); fixed.add(3*i + 1);
    } else if (sup.type === 'roller') {
      const ang = ((sup.angle || 0) % 360 + 360) % 360;
      if (ang === 90 || ang === 270) fixed.add(3*i);
      else fixed.add(3*i + 1);
    } else if (sup.type === 'fixed') {
      fixed.add(3*i); fixed.add(3*i + 1); fixed.add(3*i + 2);
    }
  }

  // ——— Assemble K and equivalent-load vector F ———
  const K = new Float64Array(nDof * nDof);
  const F = new Float64Array(nDof);

  for (let b = 0; b < beams.length; b++) {
    const beam = beams[b];
    const dofs = beamDofMap[b];
    if (!dofs) continue;
    const ni = nodes[nodeIdx.get(beam.startNodeId)];
    const nj = nodes[nodeIdx.get(beam.endNodeId)];
    const dx = nj.x - ni.x, dy = nj.y - ni.y;
    const L  = Math.sqrt(dx*dx + dy*dy);
    if (L < 1e-9) continue;
    const c = dx/L, s = dy/L;
    const E = beam.E || 210000, A = beam.A || 5000, I = beam.I || 50000000;
    const ea = E*A/L, L2 = L*L, L3 = L2*L, EI = E*I;

    // Local stiffness (Euler-Bernoulli)
    const kl = [
      [ ea,          0,         0,   -ea,          0,         0       ],
      [  0,  12*EI/L3,  6*EI/L2,     0, -12*EI/L3,  6*EI/L2 ],
      [  0,   6*EI/L2,  4*EI/L,      0,  -6*EI/L2,  2*EI/L  ],
      [-ea,          0,         0,    ea,          0,         0       ],
      [  0, -12*EI/L3, -6*EI/L2,     0,  12*EI/L3, -6*EI/L2 ],
      [  0,   6*EI/L2,  2*EI/L,      0,  -6*EI/L2,  4*EI/L  ],
    ];

    // Transformation: u_local = T · u_global
    const T = [
      [ c,  s, 0,  0,  0, 0],
      [-s,  c, 0,  0,  0, 0],
      [ 0,  0, 1,  0,  0, 0],
      [ 0,  0, 0,  c,  s, 0],
      [ 0,  0, 0, -s,  c, 0],
      [ 0,  0, 0,  0,  0, 1],
    ];

    // ke_global = T^T · kl · T
    const tmp = Array.from({length:6}, () => new Array(6).fill(0));
    for (let r=0;r<6;r++) for (let cc=0;cc<6;cc++) for (let k=0;k<6;k++) tmp[r][cc] += kl[r][k] * T[k][cc];
    const ke  = Array.from({length:6}, () => new Array(6).fill(0));
    for (let r=0;r<6;r++) for (let cc=0;cc<6;cc++) for (let k=0;k<6;k++) ke[r][cc]  += T[k][r] * tmp[k][cc];

    for (let r=0;r<6;r++) for (let cc=0;cc<6;cc++) K[dofs[r]*nDof + dofs[cc]] += ke[r][cc];

    // Equivalent nodal forces from beam loads: f_global = T^T · fef_local
    const fef = beamEquivLoad(beam, L, c, s);
    for (let r=0;r<6;r++) for (let k=0;k<6;k++) F[dofs[r]] += T[k][r] * fef[k];
  }

  // ——— Apply BCs (penalty method) ———
  const LARGE = 1e20;
  const Kmod  = K.slice();
  for (const d of fixed) Kmod[d*nDof + d] += LARGE;

  // ——— Solve K·u = F ———
  const u = gaussSolve(nDof, Kmod, F);
  if (!u) return { error: 'Structure is a mechanism or incorrectly constrained' };

  // ——— Reactions: R = K_orig·u − F (at support DOFs) ———
  const reactions = [];
  for (const sup of supports) {
    const i = nodeIdx.get(sup.nodeId);
    if (i === undefined) continue;
    let Rx=0, Ry=0, Rz=0;
    for (let j=0;j<nDof;j++) {
      Rx += K[(3*i  )*nDof + j] * u[j];
      Ry += K[(3*i+1)*nDof + j] * u[j];
      Rz += K[(3*i+2)*nDof + j] * u[j];
    }
    Rx -= F[3*i]; Ry -= F[3*i+1]; Rz -= F[3*i+2];
    reactions.push({ nodeId:sup.nodeId, Rx, Ry, Rz, type:sup.type });
  }

  // ——— Member end forces: f_local = kl·ul − fef_local ———
  const memberResults = [];
  for (let b=0;b<beams.length;b++) {
    const beam = beams[b];
    const dofs = beamDofMap[b];
    if (!dofs) continue;
    const ni = nodes[nodeIdx.get(beam.startNodeId)];
    const nj = nodes[nodeIdx.get(beam.endNodeId)];
    const dx = nj.x-ni.x, dy = nj.y-ni.y;
    const L  = Math.sqrt(dx*dx+dy*dy);
    if (L < 1e-9) { memberResults.push({id:beam.id,N:0,Vi:0,Mi:0,Vj:0,Mj:0,maxMoment:0,maxAxial:0}); continue; }
    const c = dx/L, s = dy/L;
    const E = beam.E||210000, A = beam.A||5000, I = beam.I||50000000;
    const ea = E*A/L, L2=L*L, L3=L2*L, EI=E*I;

    // Local displacements
    const u_g = dofs.map(d => u[d]);
    const T   = [[c,s,0,0,0,0],[-s,c,0,0,0,0],[0,0,1,0,0,0],[0,0,0,c,s,0],[0,0,0,-s,c,0],[0,0,0,0,0,1]];
    const ul  = new Array(6).fill(0);
    for (let r=0;r<6;r++) for (let cc=0;cc<6;cc++) ul[r] += T[r][cc]*u_g[cc];

    const kl = [
      [ ea,0,0,-ea,0,0],
      [0,12*EI/L3,6*EI/L2,0,-12*EI/L3,6*EI/L2],
      [0,6*EI/L2,4*EI/L,0,-6*EI/L2,2*EI/L],
      [-ea,0,0,ea,0,0],
      [0,-12*EI/L3,-6*EI/L2,0,12*EI/L3,-6*EI/L2],
      [0,6*EI/L2,2*EI/L,0,-6*EI/L2,4*EI/L],
    ];
    const fl = new Array(6).fill(0);
    for (let r=0;r<6;r++) for (let cc=0;cc<6;cc++) fl[r] += kl[r][cc]*ul[cc];

    // Subtract fef for correct member end forces
    const fef = beamEquivLoad(beam, L, c, s);
    for (let r=0;r<6;r++) fl[r] -= fef[r];

    memberResults.push({
      id:  beam.id,
      N:   fl[0],
      Vi:  fl[1],  Mi:  fl[2],
      Vj: -fl[4],  Mj: -fl[5],
      maxMoment: Math.max(Math.abs(fl[2]), Math.abs(fl[5])),
      maxAxial:  Math.abs(fl[0]),
    });
  }

  const maxDisp   = nodes.reduce((mx,n,i) => Math.max(mx, Math.sqrt(u[3*i]**2+u[3*i+1]**2)), 0);
  const maxMoment = memberResults.reduce((mx,mr) => Math.max(mx, mr.maxMoment), 0);

  return { displacements:Array.from(u), reactions, memberResults, maxDisp, maxMoment, nodeIdx };
}

// ——— Gaussian elimination with partial pivoting ———
function gaussSolve(n, Kflat, Fvec) {
  const aug = [];
  for (let i=0;i<n;i++) {
    const row = new Float64Array(n+1);
    for (let j=0;j<n;j++) row[j] = Kflat[i*n+j];
    row[n] = Fvec[i];
    aug.push(row);
  }
  for (let col=0;col<n;col++) {
    let maxRow = col;
    for (let r=col+1;r<n;r++) if (Math.abs(aug[r][col]) > Math.abs(aug[maxRow][col])) maxRow=r;
    [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];
    if (Math.abs(aug[col][col]) < 1e-10) return null;
    const piv = aug[col][col];
    for (let r=col+1;r<n;r++) {
      const f = aug[r][col] / piv;
      for (let c2=col;c2<=n;c2++) aug[r][c2] -= f * aug[col][c2];
    }
  }
  const x = new Array(n).fill(0);
  for (let i=n-1;i>=0;i--) {
    x[i] = aug[i][n];
    for (let j=i+1;j<n;j++) x[i] -= aug[i][j]*x[j];
    x[i] /= aug[i][i];
  }
  return x;
}
