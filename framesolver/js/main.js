import {
  getState, getScenarios, subscribe,
  addBeamByCoords, addSupport, removeSupport, updateSupport,
  addBeamLoad, removeBeamLoad, updateBeamLoad,
  removeBeam, removeLogicalBeam, moveNode, splitBeam,
  setBeamConn, setLogicalBeamConn,
  setResult, setMaterial, setSection,
  resetState, addScenario, switchScenario, deleteScenario,
  updateBeamProps, exportFullState, importState,
  getLogicalBeamGroups,
} from './state.js?v=19';
import { solve }              from './solver.js?v=19';
import { initCanvas }         from './canvas.js?v=19';
import { renderDiagramsInline } from './diagrams.js?v=19';
import { exportReport }       from './report.js?v=19';

// ——— Materials ———
const MATERIALS = [
  { name:'Steel S275',    E:210000, Fy:275 },
  { name:'Steel S355',    E:210000, Fy:355 },
  { name:'Aluminum 6061', E:69000,  Fy:276 },
  { name:'Custom',        E:210000, Fy:275 },
];

// Per-beam material presets (for the beam editor dropdown)
const BEAM_MATERIAL_PRESETS = {
  S275:   { E:210000, Fy:275 },
  S355:   { E:210000, Fy:355 },
  AL6061: { E:69000,  Fy:276 },
  CONC:   { E:32000,  Fy:30  },
};

let canvas = null;
let selectedBeamId    = null;
let selectedSupportId = null;

// ——— Banner ———
let bannerTimer = null;
function showBanner(msg, isError=true) {
  const b = document.getElementById('solver-banner');
  if (!b) return;
  b.textContent = msg;
  b.className = 'solver-banner' + (isError ? ' banner-error' : ' banner-info');
  b.style.display = msg ? '' : 'none';
  if (bannerTimer) clearTimeout(bannerTimer);
  if (msg && !isError) bannerTimer = setTimeout(()=>{ b.style.display='none'; }, 3000);
}

// ——— Diagrams panel ———
function refreshDiagramPanel() {
  const panel = document.getElementById('diagram-panel');
  if (!panel || panel.style.display === 'none') return;
  const { beams, nodes, results } = getState();
  const container = document.getElementById('diagram-panel-body');
  if (!container) return;
  if (!results || results.error || !results.memberResults) {
    container.innerHTML = '<div class="hint" style="padding:12px;text-align:center">Solve the structure to view diagrams</div>';
    return;
  }
  renderDiagramsInline(container, beams, nodes, results.memberResults);
}

// ——— Solve ———
function runSolve() {
  const { nodes, beams, supports } = getState();
  if (!beams.length)    { showBanner('Draw some beams first'); return; }
  if (!supports.length) { showBanner('Add at least one support (Pin/Roller/Fixed tool → click a node)'); return; }
  const r = solve(nodes, beams, supports);
  setResult(r);
  if (r && r.error) showBanner(r.error);
  else {
    showBanner('');
    // Auto-show diagram panel after successful solve
    const panel = document.getElementById('diagram-panel');
    if (panel) panel.style.display = '';
    refreshDiagramPanel();
  }
}

// ——— Add beam ———
function doAddBeam(x1, y1, x2, y2) {
  const { material, section } = getState();
  const result = addBeamByCoords(x1, y1, x2, y2, {
    E: material.E, A: section.A, I: section.I, Fy: material.Fy,
    startConn: 'rigid', endConn: 'rigid',
  });
  if (!result) showBanner('Could not add beam — check for duplicates');
  else showBanner('');
  return result;
}

// ——— Selection helpers ———
function selectBeam(physicalOrLogicalId) {
  if (!physicalOrLogicalId) {
    selectedBeamId = null;
    selectedSupportId = null;
    canvas && canvas.setSelectedBeams([]);
    renderBeamEditor(); renderSupportEditor(); renderElementsList();
    return;
  }
  // Normalize to logicalId
  const { beams } = getState();
  const phys = beams.find(b => b.id === physicalOrLogicalId);
  const logicalId = phys ? (phys.logicalId || phys.id) : physicalOrLogicalId;

  selectedBeamId    = logicalId;
  selectedSupportId = null;
  // Tell canvas to highlight ALL physical beams of this logical group
  const groups = getLogicalBeamGroups();
  const segs   = groups.get(logicalId) || [];
  canvas && canvas.setSelectedBeams(segs.map(s => s.id));
  renderBeamEditor();
  renderSupportEditor();
  renderElementsList();
}

function selectSupport(id) {
  selectedSupportId = id;
  selectedBeamId    = null;
  canvas && canvas.setSelectedBeams([]);
  renderSupportEditor();
  renderBeamEditor();
  renderElementsList();
}

// ——— Support editor ───────────────────────────────────
function renderSupportEditor() {
  const editor = document.getElementById('support-editor');
  const { supports, nodes } = getState();
  const sup = supports.find(s => s.id === selectedSupportId);

  if (!sup) { editor.style.display = 'none'; return; }
  editor.style.display = '';
  document.getElementById('no-beam-selected').style.display = 'none';

  const nodeIdx = nodes.findIndex(n => n.id === sup.nodeId);
  const node    = nodes[nodeIdx];
  document.getElementById('sup-editor-title').textContent = `${sup.type[0].toUpperCase()+sup.type.slice(1)}`;
  document.getElementById('sup-editor-node').textContent = node ? `N${nodeIdx+1}` : '';

  // Type buttons
  ['pin','roller','fixed'].forEach(t => {
    document.getElementById(`sup-type-${t}`).classList.toggle('active', sup.type === t);
  });

  // Coordinates (don't update focused field)
  const ae = document.activeElement;
  const sx = document.getElementById('sup-x');
  const sy = document.getElementById('sup-y');
  if (node) {
    if (ae !== sx) sx.value = Math.round(node.x);
    if (ae !== sy) sy.value = Math.round(node.y);
  }

  // Angle
  const angWrap = document.getElementById('sup-angle-wrap');
  angWrap.style.display = sup.type === 'roller' ? '' : 'none';
  const sa = document.getElementById('sup-angle');
  if (ae !== sa) sa.value = sup.angle || 0;
}

// ——— Beam load editor ───────────────────────────────────

function renderBeamEditor() {
  const editor  = document.getElementById('beam-editor');
  const noSel   = document.getElementById('no-beam-selected');
  const { beams, nodes } = getState();

  // Find all physical beams belonging to this logical beam
  const groups   = getLogicalBeamGroups();
  const segments = groups.get(selectedBeamId) || [];
  const firstSeg = segments[0];
  const lastSeg  = segments[segments.length - 1];

  if (!firstSeg) {
    editor.style.display = 'none';
    if (!selectedSupportId) noSel.style.display = '';
    return;
  }
  editor.style.display = '';
  noSel.style.display  = 'none';

  // Logical beam index (B1, B2...)
  const logicalIdList = [...groups.keys()];
  const lIdx = logicalIdList.indexOf(selectedBeamId);
  document.getElementById('beam-load-title').textContent = `B${lIdx+1}`;

  // Total length = sum of segment lengths
  const totalL = segments.reduce((sum,seg) => {
    const ni=nodes.find(n=>n.id===seg.startNodeId), nj=nodes.find(n=>n.id===seg.endNodeId);
    return sum + (ni&&nj ? Math.hypot(nj.x-ni.x,nj.y-ni.y) : 0);
  }, 0);
  document.getElementById('beam-editor-length').textContent = `${Math.round(totalL)} mm`;

  // Orientation: from start of first segment to end of last segment
  const ni0 = nodes.find(n=>n.id===firstSeg.startNodeId);
  const nj0 = nodes.find(n=>n.id===lastSeg.endNodeId);
  if (ni0 && nj0) {
    const angle = Math.atan2(nj0.y-ni0.y, nj0.x-ni0.x)*180/Math.PI;
    const angleFmt = (angle>=0?'+':'')+angle.toFixed(1)+'°';
    document.getElementById('beam-editor-orient').textContent =
      `α = ${angleFmt}  ·  (${Math.round(ni0.x)}, ${Math.round(ni0.y)}) → (${Math.round(nj0.x)}, ${Math.round(nj0.y)})`;
  }

  // Coordinate inputs for logical beam endpoints
  const ae = document.activeElement;
  const cx1 = document.getElementById('bcoord-x1');
  const cy1 = document.getElementById('bcoord-y1');
  const cx2 = document.getElementById('bcoord-x2');
  const cy2 = document.getElementById('bcoord-y2');
  if (ni0 && nj0) {
    if (ae !== cx1) cx1.value = Math.round(ni0.x);
    if (ae !== cy1) cy1.value = Math.round(ni0.y);
    if (ae !== cx2) cx2.value = Math.round(nj0.x);
    if (ae !== cy2) cy2.value = Math.round(nj0.y);
  }

  // Per-beam property inputs (use first segment, all segments share the same material)
  const eE  = document.getElementById('bprop-E');
  const eFy = document.getElementById('bprop-Fy');
  const eA  = document.getElementById('bprop-A');
  const eI  = document.getElementById('bprop-I');
  if (ae !== eE)  eE.value  = firstSeg.E;
  if (ae !== eFy) eFy.value = firstSeg.Fy;
  if (ae !== eA)  eA.value  = firstSeg.A;
  if (ae !== eI)  eI.value  = firstSeg.I;

  // Connections — show logical beam end connections (not internal split points)
  document.getElementById('bconn-start-rigid').classList.toggle('active', firstSeg.startConn==='rigid');
  document.getElementById('bconn-start-hinge').classList.toggle('active', firstSeg.startConn==='hinge');
  document.getElementById('bconn-end-rigid'  ).classList.toggle('active', lastSeg.endConn   ==='rigid');
  document.getElementById('bconn-end-hinge'  ).classList.toggle('active', lastSeg.endConn   ==='hinge');

  // Load list — show ALL loads from ALL segments, with position in logical beam frame
  let cumulL = 0;
  const allLoadCards = [];
  for (const seg of segments) {
    const ni = nodes.find(n=>n.id===seg.startNodeId), nj = nodes.find(n=>n.id===seg.endNodeId);
    const segL = ni&&nj ? Math.hypot(nj.x-ni.x,nj.y-ni.y) : 0;
    for (const ld of (seg.loads||[])) {
      allLoadCards.push(buildLoadCard(seg.id, ld, cumulL, totalL));
    }
    cumulL += segL;
  }

  const list = document.getElementById('beam-load-list');
  if (!allLoadCards.length) {
    list.innerHTML = '<div class="hint" style="font-size:11px;padding:6px 0">No loads — add one above</div>';
  } else {
    list.innerHTML = allLoadCards.join('');
    list.querySelectorAll('[data-load-field]').forEach(inp => {
      inp.addEventListener('change', e => {
        const card    = e.target.closest('[data-load-id]');
        const loadId  = +card.dataset.loadId;
        const beamId  = +card.dataset.beamId;
        const field   = e.target.dataset.loadField;
        const val     = parseFloat(e.target.value);
        if (isNaN(val)) return;

        if (field === '_F' || field === '_theta') {
          const { beams } = getState();
          const seg = beams.find(b => b.id === beamId);
          const ld  = seg && seg.loads.find(l => l.id === loadId);
          if (!ld) return;
          const Fcur  = Math.sqrt((ld.Fx||0)**2 + (ld.Fy||0)**2);
          const thCur = Math.atan2(ld.Fy||0, ld.Fx||0);
          const F2    = field==='_F'     ? Math.max(0,val) : Fcur;
          const th2   = field==='_theta' ? val*Math.PI/180 : thCur;
          updateBeamLoad(beamId, loadId, 'Fx', F2 * Math.cos(th2));
          updateBeamLoad(beamId, loadId, 'Fy', F2 * Math.sin(th2));
        } else {
          updateBeamLoad(beamId, loadId, field, val);
        }
      });
    });
  }
}

function buildLoadCard(beamId, ld) {
  const { beams, nodes } = getState();
  const beam = beams.find(b => b.id === beamId);
  const ni   = beam && nodes.find(n=>n.id===beam.startNodeId);
  const nj   = beam && nodes.find(n=>n.id===beam.endNodeId);
  const L    = (ni && nj) ? Math.round(Math.hypot(nj.x-ni.x, nj.y-ni.y)) : 6000;

  const label = { udl:'UDL', point:'Point Load', moment:'Moment' }[ld.type] || ld.type;
  let fields = '';

  if (ld.type === 'udl') {
    const x2def = ld.x2 != null ? ld.x2 : L;
    fields = `
      <div class="load-field-row">
        <div class="input-labeled"><label>w (N/mm, ↓ = +)</label>
          <input type="number" value="${ld.w||0}" step="1" data-load-field="w"></div>
        <div class="input-labeled"><label>From (mm)</label>
          <input type="number" value="${ld.x1??0}" step="100" min="0" max="${L}" data-load-field="x1"></div>
        <div class="input-labeled"><label>To (mm)</label>
          <input type="number" value="${x2def}" step="100" min="0" max="${L}" data-load-field="x2"></div>
      </div>`;
  } else if (ld.type === 'point') {
    // Use polar: F (magnitude, always positive) + θ (degrees, 0=right, 90=up CCW)
    const Fx = ld.Fx||0, Fy = ld.Fy||0;
    const F  = Math.sqrt(Fx*Fx + Fy*Fy) || 0;
    const th = Math.round(Math.atan2(Fy, Fx)*180/Math.PI);
    fields = `
      <div class="load-field-row">
        <div class="input-labeled"><label>F (N)</label>
          <input type="number" value="${F.toFixed(0)}" step="100" min="0" data-load-field="_F"></div>
        <div class="input-labeled"><label>θ (°, 0=→, 90=↑)</label>
          <input type="number" value="${th}" step="15" min="-180" max="180" data-load-field="_theta"></div>
        <div class="input-labeled"><label>Pos along beam (0–1)</label>
          <input type="number" value="${ld.pos??0.5}" step="0.1" min="0" max="1" data-load-field="pos"></div>
      </div>
      <div style="font-size:10px;color:var(--text3);margin-top:3px">
        Fx = ${Fx.toFixed(0)} N,  Fy = ${Fy.toFixed(0)} N
      </div>`;
  } else if (ld.type === 'moment') {
    fields = `
      <div class="load-field-row">
        <div class="input-labeled"><label>M (N·mm, CCW+)</label>
          <input type="number" value="${ld.M||0}" step="1000000" data-load-field="M"></div>
        <div class="input-labeled"><label>Pos (0=start)</label>
          <input type="number" value="${ld.pos??0.5}" step="0.1" min="0" max="1" data-load-field="pos"></div>
      </div>`;
  }

  return `
    <div class="load-card" data-load-id="${ld.id}">
      <div class="load-card-header">
        <span class="load-type-tag">${label}</span>
        <button class="load-del-btn" data-beam-id="${beamId}" data-load-id="${ld.id}">✕</button>
      </div>
      ${fields}
    </div>`;
}

// ——— Add new load ———
function addNewLoad(type) {
  if (!selectedBeamId) return;
  const groups = getLogicalBeamGroups();
  const segs   = groups.get(selectedBeamId);
  if (!segs || !segs.length) return;

  if (type === 'udl') {
    // UDL across all segments of the logical beam
    const { nodes } = getState();
    for (const seg of segs) {
      const ni = nodes.find(n=>n.id===seg.startNodeId), nj = nodes.find(n=>n.id===seg.endNodeId);
      const L  = ni && nj ? Math.hypot(nj.x-ni.x, nj.y-ni.y) : 6000;
      addBeamLoad(seg.id, { type:'udl', w:10, x1:0, x2:L });
    }
  } else {
    // Point load / moment — add to the middle segment at midspan
    const midSeg = segs[Math.floor(segs.length / 2)];
    if (type === 'point')  addBeamLoad(midSeg.id, { type:'point',  Fx:0, Fy:-5000, pos:0.5 });
    if (type === 'moment') addBeamLoad(midSeg.id, { type:'moment', M:5e6, pos:0.5 });
  }
}

// ——— Results ———
function fmt(v, d=2) { return isFinite(v) ? (+v).toFixed(d) : '—'; }

function renderResults() {
  const { results, nodes } = getState();
  const nodeOf = new Map(nodes.map((n,i)=>[n.id,i+1]));
  const sum  = document.getElementById('results-summary');
  const mDiv = document.getElementById('results-members');
  const rDiv = document.getElementById('results-reactions');
  const dDiv = document.getElementById('results-displacements');

  if (!results) {
    sum.innerHTML='<div class="hint">Press ▶ Solve to run analysis</div>';
    mDiv.innerHTML=''; rDiv.innerHTML=''; dDiv.innerHTML=''; return;
  }
  if (results.error) {
    sum.innerHTML=`<div class="hint error-text">⚠ ${results.error}</div>`;
    mDiv.innerHTML=''; rDiv.innerHTML=''; dDiv.innerHTML=''; return;
  }

  sum.innerHTML=`
    <div class="result-row"><span>Status</span><span class="ok-text">✓ Solved</span></div>
    <div class="result-row"><span>Max displacement</span><span>${fmt(results.maxDisp)} mm</span></div>
    <div class="result-row"><span>Max moment</span><span>${fmt(results.maxMoment/1e6)} kN·m</span></div>`;

  if (results.memberResults.length) {
    // Show one row per LOGICAL beam (split segments are invisible to the user)
    const mrMap   = new Map(results.memberResults.map(mr => [mr.id, mr]));
    const groups  = getLogicalBeamGroups();
    let h = `<table class="res-table"><tr><th>Beam</th><th>N(kN)</th><th>Vi(kN)</th><th>Mi(kN·m)</th><th>Vj(kN)</th><th>Mj(kN·m)</th></tr>`;
    let lIdx = 0;
    groups.forEach((segs) => {
      // Aggregate: N from first segment, end forces from boundary segments
      const mrFirst = mrMap.get(segs[0].id);
      const mrLast  = mrMap.get(segs[segs.length - 1].id);
      if (!mrFirst) { lIdx++; return; }
      const N   = mrFirst.N;
      const Vi  = mrFirst.Vi;
      const Mi  = mrFirst.Mi;
      const Vj  = mrLast ? mrLast.Vj : mrFirst.Vj;
      const Mj  = mrLast ? mrLast.Mj : mrFirst.Mj;
      const cls = N > 10 ? 'tension' : N < -10 ? 'compression' : '';
      h += `<tr class="${cls}"><td>B${lIdx+1}</td>
        <td>${fmt(N/1000)}</td><td>${fmt(Vi/1000)}</td><td>${fmt(Mi/1e6)}</td>
        <td>${fmt(Vj/1000)}</td><td>${fmt(Mj/1e6)}</td></tr>`;
      lIdx++;
    });
    mDiv.innerHTML = h + '</table>';
  } else mDiv.innerHTML='';

  if (results.reactions.length) {
    let h=`<table class="res-table"><tr><th>Node</th><th>Rx(kN)</th><th>Ry(kN)</th><th>Rz(kN·m)</th></tr>`;
    for(const r of results.reactions)
      h+=`<tr><td>N${nodeOf.get(r.nodeId)||'?'}</td><td>${fmt(r.Rx/1000)}</td><td>${fmt(r.Ry/1000)}</td><td>${fmt(r.Rz/1e6)}</td></tr>`;
    rDiv.innerHTML=h+'</table>';
  } else rDiv.innerHTML='';

  if (results.displacements && nodes.length) {
    const dis=results.displacements;
    let h=`<table class="res-table"><tr><th>Node</th><th>ux(mm)</th><th>uy(mm)</th><th>θ(mrad)</th></tr>`;
    nodes.forEach((n,i)=>h+=`<tr><td>N${i+1}</td><td>${fmt(dis[3*i])}</td><td>${fmt(dis[3*i+1])}</td><td>${fmt(dis[3*i+2]*1000)}</td></tr>`);
    dDiv.innerHTML=h+'</table>';
  } else dDiv.innerHTML='';

  renderSanityChecks();
}

// ——— Sanity checks ———
function renderSanityChecks() {
  const div = document.getElementById('results-sanity');
  if (!div) return;
  const { results, beams, nodes, supports } = getState();

  // Physical counts for DSI
  const m = beams.length;
  const n = nodes.length;
  let r = 0;
  for (const s of supports) {
    if (s.type==='fixed') r+=3;
    else if (s.type==='pin') r+=2;
    else r+=1;
  }
  // Hinge count: external only (not internal split nodes)
  let h = 0;
  for (const b of beams) {
    if (b.startConn==='hinge') h++;
    if (b.endConn==='hinge') h++;
  }
  const DSI = 3*m + r - 3*n - h;
  const cls = DSI < 0 ? ['Mechanism (unstable)', 'var(--red)']
             : DSI === 0 ? ['Statically determinate', 'var(--green)']
             : [`Indeterminate — deg. ${DSI}`, 'var(--accent)'];

  let html = `
    <div class="sanity-row">
      <span class="sanity-formula">DSI = 3·${m}+${r}−3·${n}−${h} = <b>${DSI}</b></span>
      <span class="sanity-badge" style="background:${cls[1]}1a;color:${cls[1]};border-color:${cls[1]}">${cls[0]}</span>
    </div>`;

  if (results && !results.error && results.reactions) {
    // Global equilibrium
    let sFx=0, sFy=0;
    for (const b of beams) for (const ld of (b.loads||[])) {
      if (ld.type==='point') { sFx+=ld.Fx||0; sFy+=ld.Fy||0; }
      if (ld.type==='udl') {
        const ni=nodes.find(nn=>nn.id===b.startNodeId), nj=nodes.find(nn=>nn.id===b.endNodeId);
        if(ni&&nj){
          const bLen=Math.hypot(nj.x-ni.x,nj.y-ni.y);
          const angle=Math.atan2(nj.y-ni.y,nj.x-ni.x);
          const c=Math.cos(angle), s2=Math.sin(angle);
          const x1=ld.x1??0, x2=ld.x2??bLen;
          const W=(ld.w||0)*(x2-x1);
          sFx-=W*s2; sFy-=W*c; // w acts perpendicular to beam, gravity component
        }
      }
    }
    let rFx=0, rFy=0;
    for (const r2 of results.reactions) { rFx+=r2.Rx; rFy+=r2.Ry; }
    const tol=10; // 10 N
    const okX=Math.abs(sFx+rFx)<tol, okY=Math.abs(sFy+rFy)<tol;
    const fmtKN = v => (v/1000).toFixed(2);
    html += `
      <div class="sanity-row" style="margin-top:5px">
        <span class="sanity-formula">ΣFx: ${fmtKN(sFx)}+${fmtKN(rFx)} = ${fmtKN(sFx+rFx)} kN</span>
        <span class="sanity-badge ${okX?'sanity-pass':'sanity-fail'}">${okX?'✓ OK':'✗ FAIL'}</span>
      </div>
      <div class="sanity-row">
        <span class="sanity-formula">ΣFy: ${fmtKN(sFy)}+${fmtKN(rFy)} = ${fmtKN(sFy+rFy)} kN</span>
        <span class="sanity-badge ${okY?'sanity-pass':'sanity-fail'}">${okY?'✓ OK':'✗ FAIL'}</span>
      </div>`;

    // Max displacement check
    if (results.maxDisp > 0) {
      const allL = beams.map(b => { const ni=nodes.find(nn=>nn.id===b.startNodeId),nj=nodes.find(nn=>nn.id===b.endNodeId); return ni&&nj?Math.hypot(nj.x-ni.x,nj.y-ni.y):0; });
      const maxL = Math.max(...allL, 1);
      const ratio = results.maxDisp / maxL;
      const okDisp = ratio < 1/150;
      html += `
        <div class="sanity-row">
          <span class="sanity-formula">δ_max/L = ${results.maxDisp.toFixed(2)}/${Math.round(maxL)} = 1/${Math.round(1/Math.max(ratio,1e-9))}</span>
          <span class="sanity-badge ${okDisp?'sanity-pass':'sanity-warn'}">${okDisp?'✓ OK':'⚠ Large'}</span>
        </div>`;
    }
  }

  div.innerHTML = html;

  // Math panel — populate once
  const mp = document.getElementById('math-panel');
  if (mp && !mp.dataset.filled) {
    mp.dataset.filled = '1';
    mp.innerHTML = `
      <div class="math-block">
        <div class="math-heading">Direct Stiffness Method (DSM)</div>
        <p class="math-text">Each beam element has 3 DOFs per node (u, v, θ). The <em>local</em> element stiffness matrix [k̄] (6×6) is assembled into the global [K] (3n×3n) via the rotation transform [T]:</p>
        <div class="math-eq">[K] = Σ [T]ᵀ [k̄] [T]</div>
        <div class="math-text" style="margin-top:6px">Boundary conditions applied via <em>penalty method</em>: K<sub>ii</sub> += 10²⁰ for each constrained DOF.</div>
        <div class="math-eq">[K]{d} = {F} → {d} = [K]⁻¹{F}</div>
        <div class="math-heading" style="margin-top:10px">Element Local Stiffness (Euler-Bernoulli)</div>
        <div class="math-eq" style="font-size:10px">k̄ = [ EA/L, 0, 0, -EA/L, 0, 0<br>
&nbsp;&nbsp;&nbsp;&nbsp;0, 12EI/L³, 6EI/L², 0, -12EI/L³, 6EI/L²<br>
&nbsp;&nbsp;&nbsp;&nbsp;0, 6EI/L², 4EI/L, 0, -6EI/L², 2EI/L<br>
&nbsp;&nbsp;&nbsp;&nbsp;-EA/L, …symmetric… ]</div>
        <div class="math-heading" style="margin-top:10px">Hinge (Moment Release)</div>
        <div class="math-text">A hinge end gets its own private θ-DOF, decoupled from the node rotation. This enforces M=0 at that connection.</div>
        <div class="math-heading" style="margin-top:10px">Structural Classification</div>
        <div class="math-eq">DSI = 3m + r − 3n − h</div>
        <div class="math-text">m = members, r = reactions, n = nodes, h = hinge releases<br>DSI &lt; 0: mechanism · DSI = 0: determinate · DSI &gt; 0: indeterminate</div>
        <div class="math-heading" style="margin-top:10px">Member Forces Recovery</div>
        <div class="math-text">After solving for global {d}, local forces = [k̄][T]{d_elem} − {FEF} where {FEF} = fixed-end forces from element loads.</div>
      </div>`;
  }
}

// ——— Elements list ———
function renderElementsList() {
  const { supports, nodes } = getState();
  const nodeOf = new Map(nodes.map((n,i)=>[n.id,i+1]));
  const list   = document.getElementById('elements-list');
  const groups = getLogicalBeamGroups();

  let h = '';
  let lIdx = 0;
  groups.forEach((segs, lid) => {
    const firstSeg = segs[0], lastSeg = segs[segs.length-1];
    const sc = firstSeg.startConn==='hinge'?'H':'R';
    const ec = lastSeg.endConn==='hinge'?'H':'R';
    const sel = selectedBeamId===lid ? ' selected' : '';
    const totalLoads = segs.reduce((sum,s)=>sum+(s.loads||[]).length, 0);
    const badge = totalLoads ? `<span class="el-ld-badge">${totalLoads}</span>` : '';
    h += `<div class="el-item${sel}">
      <span class="el-label el-beam-link" data-beam="${lid}">B${lIdx+1} [${sc}|${ec}]${badge}</span>
      <button class="el-del" data-type="beam" data-id="${lid}">✕</button>
    </div>`;
    lIdx++;
  });
  for (const s of supports) {
    const ang = s.angle ? ` ${s.angle}°` : '';
    const selS = selectedSupportId === s.id ? ' selected' : '';
    h += `<div class="el-item${selS}">
      <span class="el-label el-sup-link" data-sup="${s.id}">${s.type[0].toUpperCase()+s.type.slice(1)} @ N${nodeOf.get(s.nodeId)||'?'}${ang}</span>
      <button class="el-del" data-type="support" data-id="${s.id}">✕</button>
    </div>`;
  }
  list.innerHTML = h || '<div class="hint" style="font-size:11px">Draw beams on the canvas →</div>';
}

// ——— Scenario bar ———
function renderScenarioBar() {
  const sc = getScenarios();
  const tabs = document.getElementById('sc-tabs');
  tabs.innerHTML = '';
  sc.forEach((s,i) => {
    const t = document.createElement('button');
    t.className = 'sc-tab' + (s.active?' active':'');
    t.textContent = s.name;
    t.onclick = () => switchScenario(i);
    if (sc.length > 1) {
      const x = document.createElement('span'); x.className='sc-tab-del'; x.textContent='×';
      x.onclick = e => { e.stopPropagation(); deleteScenario(i); }; t.appendChild(x);
    }
    tabs.appendChild(t);
  });
}

// ——— Example: portal frame with UDL ———
// Example: two-bay frame — a central column connects to the MIDDLE of the top beam,
// demonstrating mid-beam auto-split. The top beam (added first) is automatically
// split into B1 and B2 when the central column endpoint snaps to its midspan.
//
//       N3 ——— B1 ——— N4(mid) ——— B2 ——— N5
//       |                |                |
//      B3              B4(col)           B5
//       |                |                |
//      N1              N2               N6
//  (fixed)           (pin)           (fixed)
//
// Loads: UDL 10 N/mm gravity on B1 and B2 (top beam segments)
//        Lateral 8 kN point load at mid-height of left column (B3)
function loadExample() {
  resetState();
  selectedBeamId = null;
  canvas && canvas.setSelectedBeams([]);

  // Step 1: top beam across full width — (0,4000) → (6000,4000)
  //         This is ONE beam before the central column is added.
  const rTop = doAddBeam(0, 4000, 6000, 4000);

  // Step 2: left and right columns — snap to the already-existing end nodes
  const rLeft  = doAddBeam(0,    0, 0,    4000);  // left column
  const rRight = doAddBeam(6000, 0, 6000, 4000);  // right column

  // Step 3: central column — its TOP endpoint (3000,4000) lies exactly on the
  //         midspan of rTop, so addBeamByCoords calls splitBeam automatically.
  //         rTop is now split into two beams (B1 left-half, B2 right-half).
  const rCentre = doAddBeam(3000, 0, 3000, 4000);  // central column

  // Supports
  const { nodes, beams } = getState();
  const nBL = nodes.find(n=>n.x===0    && n.y===0);
  const nBC = nodes.find(n=>n.x===3000 && n.y===0);
  const nBR = nodes.find(n=>n.x===6000 && n.y===0);
  if (nBL) addSupport(nBL.id, 'fixed');
  if (nBC) addSupport(nBC.id, 'pin');
  if (nBR) addSupport(nBR.id, 'fixed');

  // Loads: UDL on both top beam halves, lateral load mid-height of left column
  // After split, find the two top-beam beams (horizontal at y=4000)
  const topBeams = beams.filter(b => {
    const ni = nodes.find(n=>n.id===b.startNodeId), nj = nodes.find(n=>n.id===b.endNodeId);
    return ni && nj && Math.abs(ni.y-4000)<1 && Math.abs(nj.y-4000)<1;
  });
  topBeams.forEach(b => addBeamLoad(b.id, { type:'udl', w:10 }));

  // Lateral point load halfway up the left column
  if (rLeft) addBeamLoad(rLeft.beamId, { type:'point', Fx:8000, Fy:0, pos:0.5 });

  setTimeout(() => canvas && canvas.fitToContent(), 60);
}

// ——— Init ———
document.addEventListener('DOMContentLoaded', () => {

  // Material
  const matSel = document.getElementById('material-select');
  MATERIALS.forEach((m,i) => {
    const opt = document.createElement('option'); opt.value=i; opt.textContent=m.name; matSel.appendChild(opt);
  });
  matSel.addEventListener('change', () => {
    const m = MATERIALS[+matSel.value];
    setMaterial({ E:m.E, Fy:m.Fy });
    document.getElementById('custom-material').style.display = +matSel.value===3 ? '' : 'none';
  });
  document.getElementById('custom-E' ).addEventListener('input', e=>setMaterial({E:+e.target.value}));
  document.getElementById('custom-Fy').addEventListener('input', e=>setMaterial({Fy:+e.target.value}));
  document.getElementById('input-area'   ).addEventListener('input', e=>setSection({A:+e.target.value||5000}));
  document.getElementById('input-inertia').addEventListener('input', e=>setSection({I:+e.target.value||50000000}));

  // Canvas
  canvas = initCanvas(document.getElementById('truss-svg'), getState, {
    onAddBeam: (_,x1,y1,__,x2,y2) => doAddBeam(x1,y1,x2,y2),
    onSplitAndConnect: (beamId, t) => splitBeam(beamId, t),
    onAddSupport: (nodeId, type) => {
      const angle = +(document.getElementById('add-support-angle')?.value)||0;
      addSupport(nodeId, type, angle);
      // Show roller angle input only when roller tool active
    },
    onDeleteElement: (type, id) => {
      if (type==='beam') {
        // id is a physical beam id from canvas click — convert to logicalId
        const { beams } = getState();
        const phys = beams.find(b => b.id === id);
        const lid  = phys ? (phys.logicalId || phys.id) : id;
        if (lid === selectedBeamId) { selectedBeamId=null; canvas.setSelectedBeams([]); }
        removeLogicalBeam(lid);
      } else if (type==='support') {
        removeSupport(id);
      } else if (type==='node') {
        const { beams } = getState();
        const lids = new Set(beams.filter(b=>b.startNodeId===id||b.endNodeId===id).map(b=>b.logicalId||b.id));
        lids.forEach(lid => {
          if (lid===selectedBeamId) { selectedBeamId=null; canvas.setSelectedBeams([]); }
          removeLogicalBeam(lid);
        });
      }
    },
    onMoveNode: (id,x,y) => moveNode(id,x,y),
    onSelectBeam: id => selectBeam(id),
    onMoveLoad: (beamId, loadId, field, val) => updateBeamLoad(beamId, loadId, field, val),
  });

  // Tool buttons
  document.querySelectorAll('.tool-btn[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tool-btn[data-mode]').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      canvas.setTool(btn.dataset.mode);
      // Show roller angle input when roller tool selected
      const isRoller = btn.dataset.mode === 'add-roller';
      document.getElementById('roller-angle-panel').style.display = isRoller ? '' : 'none';
    });
  });

  // Beam connection buttons — operate on logical beam endpoints
  document.getElementById('bconn-start-rigid').addEventListener('click',()=>{ if(selectedBeamId) setLogicalBeamConn(selectedBeamId,'start','rigid'); });
  document.getElementById('bconn-start-hinge').addEventListener('click',()=>{ if(selectedBeamId) setLogicalBeamConn(selectedBeamId,'start','hinge'); });
  document.getElementById('bconn-end-rigid'  ).addEventListener('click',()=>{ if(selectedBeamId) setLogicalBeamConn(selectedBeamId,'end',  'rigid'); });
  document.getElementById('bconn-end-hinge'  ).addEventListener('click',()=>{ if(selectedBeamId) setLogicalBeamConn(selectedBeamId,'end',  'hinge'); });

  // Add load buttons
  document.getElementById('btn-add-udl'   ).addEventListener('click',()=>addNewLoad('udl'));
  document.getElementById('btn-add-point' ).addEventListener('click',()=>addNewLoad('point'));
  document.getElementById('btn-add-moment').addEventListener('click',()=>addNewLoad('moment'));

  // Delete load (event delegation on the list)
  document.getElementById('beam-load-list').addEventListener('click', e => {
    if (e.target.classList.contains('load-del-btn')) {
      removeBeamLoad(+e.target.dataset.beamId, +e.target.dataset.loadId);
    }
  });

  // Per-beam material preset
  document.getElementById('bprop-mat-select').addEventListener('change', e => {
    const preset = BEAM_MATERIAL_PRESETS[e.target.value];
    if (!preset || !selectedBeamId) return;
    updateBeamProps(selectedBeamId, { E: preset.E, Fy: preset.Fy });
    // Reset select to placeholder
    e.target.value = '';
  });

  // Support editor: type buttons
  ['pin','roller','fixed'].forEach(t => {
    document.getElementById(`sup-type-${t}`).addEventListener('click', () => {
      if (!selectedSupportId) return;
      updateSupport(selectedSupportId, { type: t });
    });
  });

  // Support editor: node position
  document.getElementById('sup-x').addEventListener('change', e => {
    if (!selectedSupportId) return;
    const { supports, nodes } = getState();
    const sup  = supports.find(s => s.id === selectedSupportId); if (!sup) return;
    const node = nodes.find(n => n.id === sup.nodeId); if (!node) return;
    moveNode(sup.nodeId, parseFloat(e.target.value)||node.x, node.y);
  });
  document.getElementById('sup-y').addEventListener('change', e => {
    if (!selectedSupportId) return;
    const { supports, nodes } = getState();
    const sup  = supports.find(s => s.id === selectedSupportId); if (!sup) return;
    const node = nodes.find(n => n.id === sup.nodeId); if (!node) return;
    moveNode(sup.nodeId, node.x, parseFloat(e.target.value)||node.y);
  });

  // Support editor: angle
  document.getElementById('sup-angle').addEventListener('change', e => {
    if (!selectedSupportId) return;
    updateSupport(selectedSupportId, { angle: parseFloat(e.target.value)||0 });
  });

  // Elements list delegation
  document.getElementById('elements-list').addEventListener('click', e => {
    if (e.target.classList.contains('el-del')) {
      const type = e.target.dataset.type, id = +e.target.dataset.id;
      if (type==='beam') {
        if (id===selectedBeamId) { selectedBeamId=null; canvas&&canvas.setSelectedBeams([]); }
        removeLogicalBeam(id);
      } else {
        if (id===selectedSupportId) { selectedSupportId=null; }
        removeSupport(id);
      }
    } else if (e.target.classList.contains('el-beam-link')) {
      selectBeam(+e.target.dataset.beam);
    } else if (e.target.classList.contains('el-sup-link')) {
      selectSupport(+e.target.dataset.sup);
    }
  });

  // Snap / grid
  document.getElementById('snap-grid').addEventListener('change', e => {
    canvas.setSnap(e.target.checked, +document.getElementById('grid-spacing').value||500);
  });
  document.getElementById('grid-spacing').addEventListener('input', e => {
    canvas.setSnap(document.getElementById('snap-grid').checked, +e.target.value||500);
  });

  // Solve
  document.getElementById('btn-solve').addEventListener('click', runSolve);

  // Diagrams panel toggle
  document.getElementById('btn-diagrams').addEventListener('click', () => {
    const panel = document.getElementById('diagram-panel');
    if (!panel) return;
    const showing = panel.style.display !== 'none';
    panel.style.display = showing ? 'none' : '';
    if (!showing) refreshDiagramPanel();
    document.getElementById('btn-diagrams').textContent = showing ? '📊 Diagrams' : '📊 Hide';
  });

  // Export
  document.getElementById('btn-export').addEventListener('click', () => {
    exportReport(getState(), document.getElementById('truss-svg'));
  });

  // Save
  document.getElementById('btn-save').addEventListener('click', () => {
    const data = exportFullState();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = 'frame-structure.json';
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
    showBanner('Structure saved', false);
  });

  // Load
  document.getElementById('btn-load').addEventListener('change', e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(ev.target.result);
        importState(data);
        selectedBeamId = null;
        canvas && canvas.setSelectedBeams([]);
        setTimeout(() => canvas && canvas.fitToContent(), 60);
        showBanner('Structure loaded', false);
      } catch(err) {
        showBanner('Failed to load file: ' + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = ''; // allow re-loading same file
  });

  // Coordinate inputs (fires on change / Enter) — operate on logical beam endpoints
  function wireCoordInput(id, getNodeId, axis) {
    document.getElementById(id).addEventListener('change', e => {
      if (!selectedBeamId) return;
      const groups = getLogicalBeamGroups();
      const segs   = groups.get(selectedBeamId);
      if (!segs || !segs.length) return;
      const { nodes } = getState();
      const nid  = getNodeId(segs[0], segs[segs.length-1]);
      const node = nodes.find(n => n.id === nid); if (!node) return;
      const val  = parseFloat(e.target.value);
      if (isNaN(val)) return;
      moveNode(nid, axis==='x' ? val : node.x, axis==='y' ? val : node.y);
    });
  }
  wireCoordInput('bcoord-x1', (first)       => first.startNodeId,    'x');
  wireCoordInput('bcoord-y1', (first)       => first.startNodeId,    'y');
  wireCoordInput('bcoord-x2', (first, last) => last.endNodeId,       'x');
  wireCoordInput('bcoord-y2', (first, last) => last.endNodeId,       'y');

  // Per-beam property inputs
  function wirePropInput(id, field) {
    document.getElementById(id).addEventListener('change', e => {
      if (!selectedBeamId) return;
      const val = parseFloat(e.target.value);
      if (!isNaN(val) && val > 0) updateBeamProps(selectedBeamId, { [field]: val });
    });
  }
  wirePropInput('bprop-E',  'E');
  wirePropInput('bprop-Fy', 'Fy');
  wirePropInput('bprop-A',  'A');
  wirePropInput('bprop-I',  'I');

  // Fit / Reset / Example
  document.getElementById('btn-fit'    ).addEventListener('click', ()=>canvas.fitToContent());
  document.getElementById('btn-reset'  ).addEventListener('click', ()=>{
    resetState(); selectedBeamId=null; canvas&&canvas.setSelectedBeams([]);
    canvas&&canvas.render(); showBanner('');
  });
  document.getElementById('btn-example').addEventListener('click', loadExample);

  // Scenarios
  document.getElementById('btn-add-scenario').addEventListener('click', addScenario);

  // Panel resize
  (function() {
    const root = document.documentElement;
    function makeResizer(handleId, cssVar, side) {
      const handle = document.getElementById(handleId);
      if (!handle) return;
      let active=false, startX=0, startW=0;
      handle.addEventListener('mousedown', e => {
        if(e.button!==0) return;
        const panelId = side==='left' ? 'left-panel' : 'right-panel';
        startW = document.getElementById(panelId).offsetWidth;
        startX=e.clientX; active=true;
        handle.classList.add('dragging');
        document.body.style.cursor='col-resize';
        document.body.style.userSelect='none';
        e.preventDefault();
      });
      document.addEventListener('mousemove', e => {
        if(!active) return;
        const dx = side==='left' ? e.clientX-startX : startX-e.clientX;
        const w = Math.max(160, Math.min(480, startW+dx));
        root.style.setProperty(cssVar, w+'px');
      });
      document.addEventListener('mouseup', () => {
        if(!active) return;
        active=false;
        handle.classList.remove('dragging');
        document.body.style.cursor='';
        document.body.style.userSelect='';
      });
    }
    makeResizer('resize-left',  '--panel-left-w',  'left');
    makeResizer('resize-right', '--panel-right-w', 'right');
  })();

  // State subscription
  subscribe(() => {
    canvas&&canvas.render();
    renderResults();
    renderElementsList();
    renderBeamEditor();
    renderSupportEditor();
    renderScenarioBar();
    refreshDiagramPanel();
    renderSanityChecks();
  });

  loadExample();
});
