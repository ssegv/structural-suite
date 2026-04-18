// Frame & Beam Solver — Scientific Analysis Report
// Master's-level structural engineering report with full DSM equations, sanity checks.
// export function exportReport(state, svgEl)

export function exportReport(state, svgEl) {
  const { nodes, beams, supports, results } = state;

  // ─── Helpers ────────────────────────────────────────────────────────────────
  const fmt   = (v, d=2) => (v==null||isNaN(+v)) ? '—' : (+v).toFixed(d);
  const fmtKN = v => fmt(v/1000, 3);
  const fmtKNm= v => fmt(v/1e6,  4);
  const fmtMPa= v => fmt(v, 3);
  const NL = (i) => `N${i+1}`;
  const BL = (i) => `B${i+1}`;
  const nodeIdxMap = new Map(nodes.map((n,i) => [n.id, i]));

  const beamLength = b => {
    const ni = nodes[nodeIdxMap.get(b.startNodeId)];
    const nj = nodes[nodeIdxMap.get(b.endNodeId)];
    if (!ni||!nj) return 0;
    return Math.hypot(nj.x-ni.x, nj.y-ni.y);
  };
  const beamAngleDeg = b => {
    const ni = nodes[nodeIdxMap.get(b.startNodeId)];
    const nj = nodes[nodeIdxMap.get(b.endNodeId)];
    if (!ni||!nj) return 0;
    return Math.atan2(nj.y-ni.y, nj.x-ni.x)*180/Math.PI;
  };

  // ─── Determinacy ────────────────────────────────────────────────────────────
  const r = supports.reduce((s,sup) => {
    if (sup.type==='pin')    return s+2;
    if (sup.type==='roller') return s+1;
    if (sup.type==='fixed')  return s+3;
    return s;
  }, 0);
  const hinges = beams.reduce((s,b) =>
    s + (b.startConn==='hinge'?1:0) + (b.endConn==='hinge'?1:0), 0);
  const n  = nodes.length;
  const m  = beams.length;
  const DSI = 3*m + r - 3*n - hinges;
  const detLabel = DSI < 0 ? `Mechanism (DSI = ${DSI})`
    : DSI === 0 ? 'Statically Determinate (DSI = 0)'
    : `Statically Indeterminate to the ${DSI}° (DSI = ${DSI})`;

  // ─── SVG capture ────────────────────────────────────────────────────────────
  let svgBlock = '';
  if (svgEl) {
    try {
      const W = svgEl.clientWidth || 800;
      const H = svgEl.clientHeight || 500;
      const clone = svgEl.cloneNode(true);
      clone.setAttribute('width',  W);
      clone.setAttribute('height', H);
      clone.style.background = '#0a0d16';
      const svgStr = new XMLSerializer().serializeToString(clone);
      const b64 = btoa(unescape(encodeURIComponent(svgStr)));
      svgBlock = `
        <div class="figure">
          <img src="data:image/svg+xml;base64,${b64}" alt="Structural model"
               style="max-width:100%;border:1px solid #1e2640;border-radius:6px;display:block;margin:0 auto">
          <div class="fig-caption">Fig. 1 — Structural model (canvas capture, to scale)</div>
        </div>`;
    } catch(e) {
      svgBlock = `<div class="figure"><div class="fig-caption">Figure capture unavailable: ${e.message}</div></div>`;
    }
  }

  // ─── Member Properties ──────────────────────────────────────────────────────
  const memberRows = beams.map((b,i) => {
    const L  = beamLength(b);
    const α  = beamAngleDeg(b);
    return `<tr>
      <td class="mono">${BL(i)}</td>
      <td class="mono">${fmt(L,0)}</td>
      <td class="mono">${fmt(α,2)}</td>
      <td class="mono">${fmt(b.E,0)}</td>
      <td class="mono">${fmt(b.A,0)}</td>
      <td class="mono">${fmt(b.I,0)}</td>
      <td class="mono">${fmt(b.Fy,1)}</td>
      <td>${b.startConn==='hinge'?'<span class="tag-hinge">Hinge</span>':'<span class="tag-rigid">Rigid</span>'}</td>
      <td>${b.endConn  ==='hinge'?'<span class="tag-hinge">Hinge</span>':'<span class="tag-rigid">Rigid</span>'}</td>
    </tr>`;
  }).join('');

  // ─── Applied Loads ──────────────────────────────────────────────────────────
  let loadsHtml = '';
  beams.forEach((b,bi) => {
    if (!b.loads || !b.loads.length) return;
    const L  = beamLength(b);
    const αR = beamAngleDeg(b)*Math.PI/180;
    const c  = Math.cos(αR), s = Math.sin(αR);
    b.loads.forEach(ld => {
      let row = '';
      if (ld.type==='udl') {
        const w   = ld.w || 0;
        const x1  = ld.x1 ?? 0;
        const x2  = ld.x2 ?? L;
        const span= x2 - x1;
        const q   = -w * c;
        const FEF_V = Math.abs(w)*span/2;
        const FEF_M = Math.abs(w)*span*span/12;
        row = `<tr>
          <td class="mono">${BL(bi)}</td><td>UDL</td>
          <td class="mono">w = ${fmt(w,2)} N/mm<br>x₁ = ${fmt(x1,0)} mm, x₂ = ${fmt(x2,0)} mm<br>span = ${fmt(span,0)} mm</td>
          <td class="mono">q<sub>⊥,local</sub> = −w·cosα = ${fmt(q,4)} N/mm<br>
            FEF: R<sub>A</sub>=R<sub>B</sub> = w·span/2 = ±${fmt(FEF_V,1)} N<br>
            FEF: M<sub>A</sub>=−M<sub>B</sub> = w·span²/12 = ±${fmt(FEF_M,0)} N·mm</td>
        </tr>`;
      } else if (ld.type==='point') {
        const Fx = ld.Fx||0, Fy = ld.Fy||0;
        const F  = Math.sqrt(Fx*Fx+Fy*Fy);
        const θ  = Math.atan2(Fy,Fx)*180/Math.PI;
        const Fa =  Fx*c + Fy*s;
        const Ft = -Fx*s + Fy*c;
        const xp = (ld.pos??0.5)*L;
        const a  = xp, bb = L-xp;
        const RA_pt = F>0 ? Math.abs(Ft)*bb*bb*(3*a+bb)/(L*L*L) : 0;
        const RB_pt = F>0 ? Math.abs(Ft)*a*a*(3*bb+a)/(L*L*L) : 0;
        row = `<tr>
          <td class="mono">${BL(bi)}</td><td>Point</td>
          <td class="mono">F = ${fmt(F,1)} N @ θ = ${fmt(θ,1)}°<br>
            F<sub>x</sub> = ${fmt(Fx,1)} N, F<sub>y</sub> = ${fmt(Fy,1)} N<br>
            pos = ${fmt(ld.pos??0.5,3)} → x<sub>p</sub> = ${fmt(xp,0)} mm from i</td>
          <td class="mono">F<sub>axial</sub> = Fₓcosα + F<sub>y</sub>sinα = ${fmt(Fa,1)} N<br>
            F<sub>trans</sub> = −Fₓsinα + F<sub>y</sub>cosα = ${fmt(Ft,1)} N<br>
            FEF: R<sub>A</sub> = |F<sub>t</sub>|·b²(3a+b)/L³ = ${fmt(RA_pt,1)} N<br>
            FEF: R<sub>B</sub> = |F<sub>t</sub>|·a²(3b+a)/L³ = ${fmt(RB_pt,1)} N</td>
        </tr>`;
      } else if (ld.type==='moment') {
        const M  = ld.M||0;
        const xp = (ld.pos??0.5)*L;
        const a  = xp, bb = L-xp;
        const RA_m = L>0 ? M*bb*(2*a-bb)/(L*L*L) : 0;
        const RB_m = L>0 ? M*a*(2*bb-a)/(L*L*L) : 0;
        row = `<tr>
          <td class="mono">${BL(bi)}</td><td>Moment</td>
          <td class="mono">M = ${fmt(M/1e6,4)} kN·m (CCW+)<br>pos = ${fmt(ld.pos??0.5,3)} → x<sub>p</sub> = ${fmt(xp,0)} mm</td>
          <td class="mono">Applied concentrated moment at x = ${fmt(xp,0)} mm<br>
            FEF: R<sub>A</sub> = M·b(2a−b)/L³ = ${fmt(RA_m,1)} N<br>
            FEF: R<sub>B</sub> = M·a(2b−a)/L³ = ${fmt(RB_m,1)} N</td>
        </tr>`;
      }
      loadsHtml += row;
    });
  });
  if (!loadsHtml) loadsHtml = '<tr><td colspan="4" style="color:#475569;text-align:center">No loads applied</td></tr>';

  // ─── Supports ───────────────────────────────────────────────────────────────
  const supRows = supports.map(s => {
    const ni  = nodeIdxMap.get(s.nodeId);
    const node= ni!==undefined ? nodes[ni] : null;
    return `<tr>
      <td class="mono">${ni!==undefined ? NL(ni) : '?'}</td>
      <td>${s.type[0].toUpperCase()+s.type.slice(1)}</td>
      <td class="mono">${node ? fmt(node.x,0) : '—'}</td>
      <td class="mono">${node ? fmt(node.y,0) : '—'}</td>
      <td class="mono">${s.angle||0}°</td>
      <td>${s.type==='pin'?'R<sub>x</sub>, R<sub>y</sub>':s.type==='roller'?'R<sub>⊥</sub>':s.type==='fixed'?'R<sub>x</sub>, R<sub>y</sub>, M<sub>z</sub>':'—'}</td>
    </tr>`;
  }).join('');

  // ─── Results section ────────────────────────────────────────────────────────
  let resultsHtml = '';
  if (!results || results.error) {
    resultsHtml = `<section><div class="no-results">
      ${results?.error
        ? `<span style="color:#f87171">⚠ Solver error: ${results.error}</span>`
        : '⚠ Structure not yet solved — press ▶ Solve before exporting for full results.'
      }
    </div></section>`;
  } else {

    // ── Global equilibrium check ─────────────────────────────────────────────
    let sumRx=0, sumRy=0, sumMo=0;
    for (const rxn of results.reactions) {
      const ni = nodeIdxMap.get(rxn.nodeId);
      const node = ni!==undefined ? nodes[ni] : null;
      sumRx += rxn.Rx||0;
      sumRy += rxn.Ry||0;
      if (node) sumMo += (rxn.Rz||0) + (rxn.Rx||0)*node.y - (rxn.Ry||0)*node.x;
    }
    // External loads
    let extFx=0, extFy=0, extMo=0;
    beams.forEach(b => {
      const ni = nodes[nodeIdxMap.get(b.startNodeId)];
      const nj = nodes[nodeIdxMap.get(b.endNodeId)];
      if (!ni||!nj) return;
      const L = beamLength(b);
      for (const ld of (b.loads||[])) {
        if (ld.type==='udl') {
          const w=ld.w||0, x1=ld.x1??0, x2=ld.x2??L;
          const span=x2-x1;
          extFy += -w*span;
          const frac=(x1+x2)/(2*L);
          extMo += (-w*span)*(ni.x+frac*(nj.x-ni.x));
        } else if (ld.type==='point') {
          extFx += ld.Fx||0; extFy += ld.Fy||0;
          const t=ld.pos??0.5;
          const px=ni.x+t*(nj.x-ni.x), py=ni.y+t*(nj.y-ni.y);
          extMo += (ld.Fy||0)*px - (ld.Fx||0)*py;
        } else if (ld.type==='moment') {
          extMo += ld.M||0;
        }
      }
    });
    const residFx=sumRx+extFx, residFy=sumRy+extFy, residM=sumMo+extMo;
    const chkFx=Math.abs(residFx)<1, chkFy=Math.abs(residFy)<1, chkM=Math.abs(residM)<1000;
    const chk = (v,pass,unit) => `
      <td class="mono ${pass?'pass':'fail'}">${fmt(v,3)} ${unit}</td>
      <td class="${pass?'pass':'fail'}">${pass?'✓ PASS':'✗ FAIL'}</td>`;

    // Reaction table
    const rxnRows = results.reactions.map(rxn => {
      const ni = nodeIdxMap.get(rxn.nodeId);
      return `<tr>
        <td class="mono">${ni!==undefined?NL(ni):'?'}</td>
        <td class="mono ${(rxn.Rx||0)>1?'pos':(rxn.Rx||0)<-1?'neg':''}">${fmtKN(rxn.Rx||0)} kN</td>
        <td class="mono ${(rxn.Ry||0)>1?'pos':(rxn.Ry||0)<-1?'neg':''}">${fmtKN(rxn.Ry||0)} kN</td>
        <td class="mono ${(rxn.Rz||0)>1e5?'pos':(rxn.Rz||0)<-1e5?'neg':''}">${fmtKNm(rxn.Rz||0)} kN·m</td>
      </tr>`;
    }).join('');

    // Member forces
    const mrMap = new Map(results.memberResults.map(mr => [mr.id, mr]));
    const memRows = beams.map((b,bi) => {
      const mr = mrMap.get(b.id);
      if (!mr) return '';
      const nCls = mr.N>10?'pos':mr.N<-10?'neg':'';
      return `<tr>
        <td class="mono">${BL(bi)}</td>
        <td class="mono ${nCls}">${fmtKN(mr.N)} kN ${mr.N>10?' (T)':mr.N<-10?' (C)':''}</td>
        <td class="mono">${fmtKN(mr.Vi)} kN</td>
        <td class="mono">${fmtKNm(mr.Mi)} kN·m</td>
        <td class="mono">${fmtKN(mr.Vj)} kN</td>
        <td class="mono">${fmtKNm(mr.Mj)} kN·m</td>
      </tr>`;
    }).join('');

    // Capacity checks
    const capRows = beams.map((b,bi) => {
      const mr = mrMap.get(b.id);
      if (!mr) return '';
      const I = b.I||50e6, A = b.A||5000, Fy = b.Fy||275;
      const c = Math.sqrt(I/A)*1.2;
      const σN  = Math.abs(mr.N)/A;
      const σMi = Math.abs(mr.Mi)*c/I;
      const σMj = Math.abs(mr.Mj)*c/I;
      const σM  = Math.max(σMi,σMj);
      const σ   = σN + σM;
      const η   = σ/Fy;
      const cls = η<0.5?'cap-ok':η<0.8?'cap-warn':'cap-fail';
      const status = η<0.5?'✓ OK':η<0.8?'⚠ CHECK':'✗ EXCEED';
      return `<tr>
        <td class="mono">${BL(bi)}</td>
        <td class="mono">${fmtMPa(c)}</td>
        <td class="mono">${fmtMPa(σN)}</td>
        <td class="mono">${fmtMPa(σM)}</td>
        <td class="mono">${fmtMPa(σ)}</td>
        <td class="mono">${fmtMPa(Fy)}</td>
        <td class="mono ${cls}">${fmt(η,3)}</td>
        <td class="${cls}">${status}</td>
      </tr>`;
    }).join('');

    // Displacements
    const dispRows = nodes.map((nd,i) => {
      const dis = results.displacements;
      if (!dis) return '';
      const ux = dis[3*i]||0, uy = dis[3*i+1]||0, θ = (dis[3*i+2]||0)*1000;
      return `<tr>
        <td class="mono">${NL(i)}</td>
        <td class="mono">${fmt(nd.x,0)}</td>
        <td class="mono">${fmt(nd.y,0)}</td>
        <td class="mono ${Math.abs(ux)>0.01?'pos':''}">${fmt(ux,4)}</td>
        <td class="mono ${Math.abs(uy)>0.01?'pos':''}">${fmt(uy,4)}</td>
        <td class="mono">${fmt(θ,4)}</td>
      </tr>`;
    }).join('');

    resultsHtml = `
    <section>
      <h2>5. Global Equilibrium Verification</h2>
      <p class="method-note">
        Equilibrium check: sum of all external applied loads + sum of all support reactions = 0.
        Residual &lt; 1 N (forces) or &lt; 1000 N·mm (moment) is accepted as numerical precision.
        Formula: ΣF<sub>x,ext</sub> + ΣR<sub>x</sub> = 0,  ΣF<sub>y,ext</sub> + ΣR<sub>y</sub> = 0,
        ΣM<sub>O,ext</sub> + ΣM<sub>O,rxn</sub> = 0  where M<sub>O,rxn</sub> = M<sub>z</sub> + R<sub>x</sub>·y − R<sub>y</sub>·x.
      </p>
      <table>
        <thead><tr><th>Equation</th><th>ΣExt loads</th><th>ΣReactions</th><th>Residual</th><th>Status</th></tr></thead>
        <tbody>
          <tr><td>ΣF<sub>x</sub></td><td class="mono">${fmt(extFx/1000,3)} kN</td><td class="mono">${fmt(sumRx/1000,3)} kN</td>${chk(residFx,chkFx,'N')}</tr>
          <tr><td>ΣF<sub>y</sub></td><td class="mono">${fmt(extFy/1000,3)} kN</td><td class="mono">${fmt(sumRy/1000,3)} kN</td>${chk(residFy,chkFy,'N')}</tr>
          <tr><td>ΣM<sub>O</sub></td><td class="mono">${fmt(extMo/1e6,4)} kN·m</td><td class="mono">${fmt(sumMo/1e6,4)} kN·m</td>${chk(residM,chkM,'N·mm')}</tr>
        </tbody>
      </table>
    </section>

    <section>
      <h2>6. Support Reactions</h2>
      <table>
        <thead><tr><th>Node</th><th>R<sub>x</sub></th><th>R<sub>y</sub></th><th>M<sub>z</sub></th></tr></thead>
        <tbody>${rxnRows}</tbody>
      </table>
    </section>

    <section>
      <h2>7. Member End Forces (Local Frame)</h2>
      <p class="method-note">
        Sign convention: N &gt; 0 = tension; V<sub>i</sub> = shear at i-end; M<sub>i</sub> = moment at i-end (sagging+).
        Recovery: {f̄} = [k̄][T]{d<sub>e</sub>} − {f̄<sub>eq</sub>}
      </p>
      <table>
        <thead><tr><th>Beam</th><th>N (axial)</th><th>V<sub>i</sub></th><th>M<sub>i</sub></th><th>V<sub>j</sub></th><th>M<sub>j</sub></th></tr></thead>
        <tbody>${memRows}</tbody>
      </table>
    </section>

    <section>
      <h2>8. Cross-Section Capacity (Linear Elastic)</h2>
      <p class="method-note">
        c = √(I/A) × 1.2 (extreme fibre estimate).
        σ<sub>axial</sub> = |N|/A.  σ<sub>bending</sub> = max(|M<sub>i</sub>|, |M<sub>j</sub>|)·c/I.
        σ<sub>combined</sub> = σ<sub>axial</sub> + σ<sub>bending</sub>.  η = σ<sub>combined</sub>/F<sub>y</sub>.
        Colours: η &lt; 0.5 = green, 0.5–0.8 = amber, &gt; 0.8 = red.
      </p>
      <table>
        <thead><tr><th>Beam</th><th>c (mm)</th><th>|N|/A (MPa)</th><th>|M|c/I (MPa)</th><th>σ<sub>comb</sub> (MPa)</th><th>F<sub>y</sub> (MPa)</th><th>η</th><th>Status</th></tr></thead>
        <tbody>${capRows}</tbody>
      </table>
    </section>

    <section>
      <h2>9. Node Displacements</h2>
      <p class="method-note">Max displacement: ${fmt(results.maxDisp,4)} mm.  Max moment: ${fmt(results.maxMoment/1e6,4)} kN·m.</p>
      <table>
        <thead><tr><th>Node</th><th>X (mm)</th><th>Y (mm)</th><th>u<sub>x</sub> (mm)</th><th>u<sub>y</sub> (mm)</th><th>θ (mrad)</th></tr></thead>
        <tbody>${dispRows}</tbody>
      </table>
    </section>`;
  }

  // ─── Date ───────────────────────────────────────────────────────────────────
  const dateStr = new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'long',year:'numeric'});

  // ─── HTML output ─────────────────────────────────────────────────────────────
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Frame Analysis Report</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{background:#0a0d16;color:#e2e8f0;font-family:Inter,system-ui,sans-serif;font-size:13px;line-height:1.6;padding:24px 36px 56px;max-width:1100px;margin:0 auto}
h1{font-size:22px;font-weight:700;color:#4f8ef7;letter-spacing:0.3px;margin-bottom:4px}
h2{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:#7c9ef7;margin:28px 0 10px;padding-bottom:5px;border-bottom:1px solid #1e2640}
h3{font-size:11px;font-weight:600;color:#8891b0;margin:14px 0 6px;text-transform:uppercase;letter-spacing:0.5px}
.report-header{margin-bottom:24px;padding-bottom:14px;border-bottom:2px solid #1e2640}
.report-meta{font-size:11px;color:#8891b0;margin-top:8px;display:flex;gap:8px;flex-wrap:wrap}
.report-meta span{background:#181d2e;padding:3px 10px;border-radius:4px;border:1px solid #1e2640}
section{margin-bottom:24px}
p.method-note{font-size:11px;color:#8891b0;background:#111520;border-left:3px solid #4f8ef7;padding:8px 12px;border-radius:0 5px 5px 0;margin-bottom:10px;line-height:1.8}
table{width:100%;border-collapse:collapse;font-size:11.5px;margin-bottom:4px}
th{background:#181d2e;color:#8891b0;padding:6px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:0.6px;border-bottom:1px solid #1e2640}
td{padding:5px 8px;border-bottom:1px solid #0f1422;vertical-align:top}
tr:hover td{background:rgba(255,255,255,0.015)}
.mono{font-family:'Courier New',monospace;font-size:11px}
.pos{color:#60a5fa}.neg{color:#f87171}
.pass{color:#4ade80;font-weight:600}.fail{color:#f87171;font-weight:600}
.cap-ok{color:#4ade80}.cap-warn{color:#fbbf24}.cap-fail{color:#f87171;font-weight:700}
.no-results{background:#181d2e;border:1px solid #2d3555;border-radius:6px;padding:16px;color:#8891b0}
.tag-hinge{background:#3a2800;color:#fbbf24;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;border:1px solid #5a3800}
.tag-rigid{background:#1a2040;color:#8891b0;padding:1px 6px;border-radius:3px;font-size:10px;border:1px solid #1e2640}
.figure{margin:12px 0 20px;text-align:center}
.fig-caption{font-size:11px;color:#4a5580;margin-top:6px;font-style:italic}
pre.eq{background:#111520;border:1px solid #1e2640;border-radius:6px;padding:14px 16px;font-family:'Courier New',monospace;font-size:11px;color:#a5b4fc;white-space:pre-wrap;line-height:1.9;margin-bottom:10px}
.info-box{background:#0f1420;border:1px solid #1e3060;border-radius:6px;padding:12px 14px;font-size:11px;color:#8891b0;line-height:1.9;margin-bottom:14px}
footer{margin-top:40px;padding-top:12px;border-top:1px solid #1e2640;font-size:11px;color:#4a5580;text-align:center}
@media print{
  body{background:#fff;color:#111;padding:12px}
  h2{color:#1a4db0;border-color:#ccc}
  .info-box,.method-note{background:#f5f7ff;border-color:#b0c0e8;color:#333}
  pre.eq{background:#f5f5f5;color:#333;border-color:#ccc}
  th{background:#f0f0f0;color:#333}
  .pos{color:#1a4db0}.neg{color:#c0392b}
  .pass{color:#166534}.fail{color:#991b1b}
  .cap-ok{color:#166534}.cap-warn{color:#92400e}.cap-fail{color:#991b1b}
  .tag-hinge{background:#fef3c7;color:#92400e;border-color:#d97706}
  .tag-rigid{background:#f1f5f9;color:#475569;border-color:#cbd5e1}
}
</style>
</head>
<body>
<div class="report-header">
  <h1>2D Frame &amp; Beam Structure — Analysis Report</h1>
  <div class="report-meta">
    <span>Date: ${dateStr}</span>
    <span>Beams: ${m}</span>
    <span>Nodes: ${n}</span>
    <span>Supports: ${supports.length}</span>
    <span>DOF: ${3*n}</span>
    <span>${detLabel}</span>
  </div>
</div>

${svgBlock}

<section>
  <h2>1. Analysis Method</h2>
  <div class="info-box">
    <strong>Direct Stiffness Method (DSM)</strong> — Euler-Bernoulli beam theory, 2D frame elements.<br>
    Each element has 6 DOF (u<sub>i</sub>, v<sub>i</sub>, θ<sub>i</sub>, u<sub>j</sub>, v<sub>j</sub>, θ<sub>j</sub>).
    Global stiffness matrix [K] is ${3*n}×${3*n}.
    Assembly: [K<sub>e,global</sub>] = [T]ᵀ[k̄<sub>e</sub>][T].<br>
    Boundary conditions: <strong>penalty method</strong> (K<sub>ii</sub> += 10²⁰).
    Internal hinges: <strong>private θ-DOF</strong> per hinged beam-end — independent rotation, zero moment transfer.<br>
    Fixed-end forces {f̄<sub>eq</sub>}: computed analytically for each load type, subtracted from global load vector.
    Member forces: {f̄} = [k̄][T]{d<sub>e</sub>} − {f̄<sub>eq</sub>}.
  </div>
</section>

<section>
  <h2>2. Member Properties</h2>
  <table>
    <thead><tr>
      <th>Beam</th><th>L (mm)</th><th>α (°)</th><th>E (MPa)</th>
      <th>A (mm²)</th><th>I (mm⁴)</th><th>F<sub>y</sub> (MPa)</th><th>i-end</th><th>j-end</th>
    </tr></thead>
    <tbody>${memberRows}</tbody>
  </table>
</section>

<section>
  <h2>3. Applied Loads &amp; Fixed-End Forces</h2>
  <table>
    <thead><tr><th>Beam</th><th>Type</th><th>Global Parameters</th><th>Local Transverse + FEF Derivation</th></tr></thead>
    <tbody>${loadsHtml}</tbody>
  </table>
</section>

<section>
  <h2>4. Support Conditions</h2>
  <table>
    <thead><tr><th>Node</th><th>Type</th><th>X (mm)</th><th>Y (mm)</th><th>Angle</th><th>Restrained DOFs</th></tr></thead>
    <tbody>${supRows||'<tr><td colspan="6" style="color:#475569;text-align:center">No supports defined</td></tr>'}</tbody>
  </table>
</section>

${resultsHtml}

<section>
  <h2>${results&&!results.error?'10':'5'}. Equations &amp; Theory Reference</h2>
  <h3>Euler-Bernoulli Beam Stiffness Matrix (local frame)</h3>
  <pre class="eq">
     EA/L      0         0      -EA/L     0        0
      0     12EI/L³   6EI/L²     0    -12EI/L³  6EI/L²
      0      6EI/L²   4EI/L      0     -6EI/L²  2EI/L
    -EA/L     0         0       EA/L     0        0
      0    -12EI/L³  -6EI/L²     0     12EI/L³  -6EI/L²
      0      6EI/L²   2EI/L      0     -6EI/L²  4EI/L
  </pre>
  <h3>Coordinate Transformation</h3>
  <pre class="eq">
  α = beam angle from horizontal,  c = cos α,  s = sin α

  λ = | c   s  0 |    [T] = diag(λ, λ)  (6×6 block diagonal)
      |-s   c  0 |
      | 0   0  1 |

  [K_global] = [T]ᵀ [k_local] [T]</pre>
  <h3>Fixed-End Forces</h3>
  <pre class="eq">
  Uniform distributed load w (transverse), span d = x₂ - x₁:
    R_A = R_B = w·d/2
    M_A = -w·d²/12  (hogging)    M_B = +w·d²/12  (sagging)

  Concentrated force P at distance a from i-end  (b = L - a):
    R_A = P·b²(3a+b)/L³         R_B = P·a²(3b+a)/L³
    M_A = P·a·b²/L²              M_B = -P·a²·b/L²

  Concentrated moment M_ext at distance a from i-end:
    R_A = M·b(2a-b)/L³          R_B = M·a(2b-a)/L³</pre>
  <h3>Bending Stress &amp; Yield Check</h3>
  <pre class="eq">
  σ_bending = M · c / I   where c = distance to extreme fibre
  σ_axial   = |N| / A
  σ_combined = σ_axial + σ_bending   (linear elastic superposition)
  η = σ_combined / F_y               (utilisation ratio)
  Yield moment:  M_y = F_y · I / c = F_y · W_el</pre>
</section>

<footer>Generated by Frame &amp; Beam Solver (Direct Stiffness Method, Euler-Bernoulli 2D) &mdash; ${dateStr}</footer>
</body>
</html>`;

  const win = window.open('', '_blank');
  if (!win) { alert('Pop-up blocked. Allow pop-ups for this site and retry.'); return; }
  win.document.open();
  win.document.write(html);
  win.document.close();
}
