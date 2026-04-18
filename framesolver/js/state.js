// Frame solver state — observer pattern
// Beams are primary objects; nodes are auto-managed.

const subs = [];
export function subscribe(fn) { subs.push(fn); }
function notify() { subs.forEach(f => f()); }

let _uid = 1;
function uid() { return _uid++; }

const DEFAULT_MAT = { E: 210000, Fy: 275 };
const DEFAULT_SEC = { A: 5000, I: 50000000 };
const SNAP = 120; // mm — snap radius for auto-node detection

function fresh() {
  return { nodes:[], beams:[], supports:[], results:null,
           material:{...DEFAULT_MAT}, section:{...DEFAULT_SEC} };
}

let scenarios = [{ name:'Scenario 1', data:fresh() }];
let activeIdx = 0;

export function getState()     { return scenarios[activeIdx].data; }
export function getScenarios() { return scenarios.map((s,i)=>({name:s.name,active:i===activeIdx})); }
function d() { return scenarios[activeIdx].data; }

// ——— Internal node helpers ———
function findNode(x,y,exclude) {
  return d().nodes.find(n=>n.id!==exclude && Math.hypot(n.x-x,n.y-y)<SNAP)||null;
}
function makeNode(x,y) { const n={id:uid(),x,y}; d().nodes.push(n); return n.id; }

// Check if (x,y) lies on beam's span → split and return new node id, or null
function snapToBeam(x,y) {
  for (const b of d().beams) {
    const ni=d().nodes.find(n=>n.id===b.startNodeId);
    const nj=d().nodes.find(n=>n.id===b.endNodeId);
    if(!ni||!nj) continue;
    const dx=nj.x-ni.x, dy=nj.y-ni.y, L2=dx*dx+dy*dy;
    if(L2<1) continue;
    const t=((x-ni.x)*dx+(y-ni.y)*dy)/L2;
    if(t<0.03||t>0.97) continue;
    const cx=ni.x+t*dx, cy=ni.y+t*dy;
    if(Math.hypot(x-cx,y-cy)<SNAP) return splitBeam(b.id,t);
  }
  return null;
}

function resolveNode(x,y) {
  const ex=findNode(x,y,null);
  if(ex) return ex.id;
  const sp=snapToBeam(x,y);
  if(sp) return sp;
  return makeNode(x,y);
}

// ——— Beams ———
// Add a beam by world coordinates. Auto-creates/snaps nodes.
// Returns {beamId, startNodeId, endNodeId, junctionNodes:[ids with ≥2 beams]}
export function addBeamByCoords(x1,y1,x2,y2,props={}) {
  const st=d();
  const s=resolveNode(x1,y1);
  const e=resolveNode(x2,y2);
  if(!s||!e||s===e) return null;
  // Prevent duplicate
  if(st.beams.find(b=>(b.startNodeId===s&&b.endNodeId===e)||(b.startNodeId===e&&b.endNodeId===s))) return null;

  const bid=uid();
  st.beams.push({
    id:bid, startNodeId:s, endNodeId:e,
    E:props.E??st.material.E, A:props.A??st.section.A,
    I:props.I??st.section.I, Fy:props.Fy??st.material.Fy,
    startConn:props.startConn||'rigid',
    endConn:props.endConn||'rigid',
    logicalId:bid,   // logical beam id — segments from the same original beam share this
    loads:[],
  });
  st.results=null;

  // Find junctions (nodes shared by ≥2 beams) → need connection type dialog
  const junctions=[];
  for(const nid of [s,e]) {
    if(st.beams.filter(b=>b.startNodeId===nid||b.endNodeId===nid).length>=2) junctions.push(nid);
  }
  notify();
  return {beamId:bid, startNodeId:s, endNodeId:e, junctionNodes:junctions};
}

export function setBeamConn(beamId,end,conn) {
  const b=d().beams.find(b=>b.id===beamId);
  if(!b) return;
  // Block changing internal joints — they are always rigid for a continuous beam
  if(end==='start') { if(b._internalStart) return; b.startConn=conn; }
  else              { if(b._internalEnd)   return; b.endConn  =conn; }
  d().results=null; notify();
}
// Set connection on a logical beam (applies to its physical start and end only)
export function setLogicalBeamConn(logicalId,end,conn) {
  const groups=getLogicalBeamGroups();
  const segs=groups.get(logicalId); if(!segs||!segs.length) return;
  if(end==='start') { segs[0].startConn=conn; }
  else              { segs[segs.length-1].endConn=conn; }
  d().results=null; notify();
}

export function removeBeam(id) {
  const st=d();
  st.beams=st.beams.filter(b=>b.id!==id);
  const used=new Set(st.beams.flatMap(b=>[b.startNodeId,b.endNodeId]));
  st.nodes=st.nodes.filter(n=>used.has(n.id));
  st.supports=st.supports.filter(s=>used.has(s.nodeId));
  st.results=null; notify();
}
// Remove all physical segments belonging to a logical beam
export function removeLogicalBeam(logicalId) {
  const st=d();
  const idsToRemove=new Set(st.beams.filter(b=>(b.logicalId||b.id)===logicalId).map(b=>b.id));
  st.beams=st.beams.filter(b=>!idsToRemove.has(b.id));
  const used=new Set(st.beams.flatMap(b=>[b.startNodeId,b.endNodeId]));
  st.nodes=st.nodes.filter(n=>used.has(n.id));
  st.supports=st.supports.filter(s=>used.has(s.nodeId));
  st.results=null; notify();
}

export function moveNode(id,x,y) {
  const n=d().nodes.find(n=>n.id===id);
  if(n){n.x=x;n.y=y;d().results=null;notify();}
}

// Split beam at parametric t → returns new node id
export function splitBeam(beamId,t) {
  const st=d();
  const b=st.beams.find(b=>b.id===beamId); if(!b) return null;
  const ni=st.nodes.find(n=>n.id===b.startNodeId), nj=st.nodes.find(n=>n.id===b.endNodeId);
  if(!ni||!nj) return null;
  const nx=ni.x+t*(nj.x-ni.x), ny=ni.y+t*(nj.y-ni.y);
  const nid=uid(); st.nodes.push({id:nid,x:nx,y:ny});
  const logicalId = b.logicalId || b.id;  // inherit logical beam identity
  // Transfer loads proportionally — loads whose extent falls in first half stay on seg1
  const bL=Math.hypot(nj.x-ni.x,nj.y-ni.y);
  const seg1Loads=[],seg2Loads=[];
  for(const ld of (b.loads||[])){
    if(ld.type==='udl'){
      const x1=ld.x1??0, x2=ld.x2??bL, split=t*bL;
      if(x2<=split) seg1Loads.push({...ld,id:uid()});
      else if(x1>=split) seg2Loads.push({...ld,id:uid(),x1:x1-split,x2:x2-split});
      else {
        // UDL spans the split — truncate on each side
        if(split-x1>1) seg1Loads.push({...ld,id:uid(),x1,x2:split});
        const newx1=0, newx2=x2-split;
        if(newx2>1) seg2Loads.push({...ld,id:uid(),x1:newx1,x2:newx2});
      }
    } else if(ld.type==='point'||ld.type==='moment'){
      const xp=(ld.pos??0.5)*bL;
      if(xp<=t*bL) seg1Loads.push({...ld,id:uid(),pos:xp/(t*bL)});
      else seg2Loads.push({...ld,id:uid(),pos:(xp-t*bL)/((1-t)*bL)});
    }
  }
  st.beams=st.beams.filter(b2=>b2.id!==beamId);
  // Internal connection at split point is always RIGID (it's the same continuous beam)
  st.beams.push({id:uid(),startNodeId:b.startNodeId,endNodeId:nid,
    E:b.E,A:b.A,I:b.I,Fy:b.Fy,startConn:b.startConn,endConn:'rigid',
    logicalId,loads:seg1Loads});
  st.beams.push({id:uid(),startNodeId:nid,endNodeId:b.endNodeId,
    E:b.E,A:b.A,I:b.I,Fy:b.Fy,startConn:'rigid',endConn:b.endConn,
    logicalId,loads:seg2Loads});
  st.results=null; notify(); return nid;
}

// Get physical beams grouped by their logical beam id, with chain order
export function getLogicalBeamGroups() {
  const beams=d().beams;
  const groups=new Map();
  for(const b of beams){
    const lid=b.logicalId||b.id;
    if(!groups.has(lid)) groups.set(lid,[]);
    groups.get(lid).push(b);
  }
  // Sort each group into chain order (start→end linkage)
  const sorted=new Map();
  for(const [lid,segs] of groups){
    if(segs.length===1){ sorted.set(lid,segs); continue; }
    // Find chain: node that is startNodeId of one seg but not endNodeId of another = chain start
    const endSet=new Set(segs.map(s=>s.endNodeId));
    const startSet=new Set(segs.map(s=>s.startNodeId));
    let head=segs.find(s=>!endSet.has(s.startNodeId));
    if(!head) head=segs[0]; // fallback (loop, shouldn't happen)
    const chain=[head];
    const remaining=new Map(segs.filter(s=>s!==head).map(s=>[s.startNodeId,s]));
    let cur=head;
    while(remaining.size){
      const next=remaining.get(cur.endNodeId);
      if(!next) break;
      chain.push(next);
      remaining.delete(cur.endNodeId);
      cur=next;
    }
    // Any stragglers (disconnected segments) just append
    for(const s of remaining.values()) chain.push(s);
    sorted.set(lid,chain);
  }
  return sorted;  // Map<logicalId → physicalBeam[]>
}

// ——— Beam loads ———
export function addBeamLoad(beamId, ld) {
  const b=d().beams.find(b=>b.id===beamId); if(!b) return null;
  const id=uid(); b.loads.push({id,...ld}); d().results=null; notify(); return id;
}
export function removeBeamLoad(beamId, loadId) {
  const b=d().beams.find(b=>b.id===beamId); if(!b) return;
  b.loads=b.loads.filter(l=>l.id!==loadId); d().results=null; notify();
}
export function updateBeamLoad(beamId, loadId, field, val) {
  const b=d().beams.find(b=>b.id===beamId); if(!b) return;
  const l=b.loads.find(l=>l.id===loadId); if(!l) return;
  l[field]=val; d().results=null; notify();
}

// ——— Supports ———
export function addSupport(nodeId,type,angle=0) {
  const idx=d().supports.findIndex(s=>s.nodeId===nodeId);
  const s={id:uid(),nodeId,type,angle};
  if(idx>=0) d().supports[idx]=s; else d().supports.push(s);
  d().results=null; notify();
}
export function removeSupport(id) { d().supports=d().supports.filter(s=>s.id!==id); d().results=null; notify(); }
export function updateSupport(supportId, props) {
  const s=d().supports.find(s=>s.id===supportId); if(!s) return;
  Object.assign(s,props); d().results=null; notify();
}

// ——— Results / material / section ———
export function setResult(r) { d().results=r; notify(); }
export function setMaterial(m){ Object.assign(d().material,m); notify(); }
export function setSection(s) { Object.assign(d().section,s); notify(); }

// ——— Reset ———
export function resetState() { scenarios[activeIdx].data=fresh(); notify(); }

// ——— Per-beam property update (applies to all segments of same logical beam) ———
export function updateBeamProps(logicalId, props) {
  const beams=d().beams;
  let changed=false;
  for(const b of beams){
    if((b.logicalId||b.id)===logicalId){ Object.assign(b,props); changed=true; }
  }
  if(changed){ d().results=null; notify(); }
}

// ——— Serialise / deserialise entire app state ———
export function exportFullState() {
  return JSON.parse(JSON.stringify({ scenarios, activeIdx, _uid }));
}

export function importState(data) {
  if(!data||!data.scenarios) return;
  scenarios = data.scenarios;
  activeIdx = data.activeIdx ?? 0;
  _uid = data._uid ?? 1;
  // Ensure _uid > all existing IDs to avoid collisions
  for(const sc of scenarios) {
    const {nodes,beams,supports}=sc.data;
    for(const n of nodes)    if(n.id>=_uid) _uid=n.id+1;
    for(const b of beams)    if(b.id>=_uid) _uid=b.id+1;
    for(const s of supports) if(s.id>=_uid) _uid=s.id+1;
    for(const b of beams) for(const l of (b.loads||[])) if(l.id>=_uid) _uid=l.id+1;
    // Clear solver results — they contain Map/Float64Array that don't survive JSON
    sc.data.results = null;
  }
  notify();
}

// ——— Scenarios ———
export function addScenario() { scenarios.push({name:`Scenario ${scenarios.length+1}`,data:fresh()}); activeIdx=scenarios.length-1; notify(); }
export function switchScenario(i){ if(i>=0&&i<scenarios.length){activeIdx=i;notify();} }
export function deleteScenario(i){ if(scenarios.length<=1)return; scenarios.splice(i,1); activeIdx=Math.min(activeIdx,scenarios.length-1); notify(); }
