// Interactive SVG canvas for the frame solver
// World: x→right, y→up.  SVG: x→right, y→down.
// World group uses scale(zoom,-zoom) so +y renders upward.
// Labels are in a SEPARATE screen-space group (layer-labels) outside the world group.

const SVG_NS   = 'http://www.w3.org/2000/svg';
const SNAP_PX  = 18;    // screen-pixel radius for mid-beam snap
const NODE_PX  = 6;     // node dot radius in screen pixels
const BEAM_HIT = 8;     // screen pixels for beam hit-test

function mk(tag, attrs) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k,v] of Object.entries(attrs||{})) e.setAttribute(k,v);
  return e;
}

export function initCanvas(svgEl, getState, callbacks) {
  const {
    onAddBeam, onSplitAndConnect,
    onAddSupport, onDeleteElement, onMoveNode,
    onSelectBeam, onMoveLoad,
  } = callbacks;

  let panX=0, panY=0, zoom=0.12;
  let tool = 'select';
  let snapEnabled = true, gridSpacing = 500;
  let selectedBeamIds = new Set();   // set of physical beam ids currently highlighted

  // Interaction
  let panning=false, panSX=0, panSY=0, panOX=0, panOY=0;
  let drawStart = null;   // { nodeId, wx, wy }
  let dragNode  = null;   // { id, origX, origY, startRaw }
  let hoverSnap = null;   // { beamId, t, wx, wy }
  let mouseW    = { x:0, y:0 };

  // Force drag state
  let forceHitAreas = [];   // [{beamId, loadId, type, sx, sy, r, nix, niy, njx, njy, beamLen, origSpan}]
  let forceDrag = null;     // active force drag state
  let hoverIntersectionSnap = null; // snap to line-beam intersection
  let _allIntersectionSnaps = [];

  // SVG layers
  const world      = svgEl.querySelector('#world');
  const lGrid      = svgEl.querySelector('#layer-grid');
  const lBeams     = svgEl.querySelector('#layer-members');
  const lSups      = svgEl.querySelector('#layer-supports');
  const lNodes     = svgEl.querySelector('#layer-nodes');
  const lRes       = svgEl.querySelector('#layer-results');
  const lRubber    = svgEl.querySelector('#layer-rubber');
  const lLabels    = svgEl.querySelector('#layer-labels');       // screen-space
  const lLoads     = svgEl.querySelector('#layer-loads-screen'); // screen-space, no world transform

  function setWorldTransform() {
    world.setAttribute('transform', `translate(${panX},${panY}) scale(${zoom},${-zoom})`);
  }
  setWorldTransform();

  // Coordinate transforms
  function w2s(wx, wy) { return { x: wx*zoom + panX, y: -wy*zoom + panY }; }
  function s2w(sx, sy) { return { x: (sx-panX)/zoom, y: -(sy-panY)/zoom }; }
  function getXY(e)    { const r=svgEl.getBoundingClientRect(); return { sx:e.clientX-r.left, sy:e.clientY-r.top }; }
  function snapW(wx,wy){ if(!snapEnabled||gridSpacing<1) return{x:wx,y:wy};
    return { x:Math.round(wx/gridSpacing)*gridSpacing, y:Math.round(wy/gridSpacing)*gridSpacing }; }

  // Line width in world units (stays ~2px on screen)
  function lw() { return Math.max(0.5, 2/zoom); }

  // ——— Find helpers ———
  function findNodeAt(sx, sy) {
    for (const n of getState().nodes) {
      const sc = w2s(n.x, n.y);
      if ((sc.x-sx)**2 + (sc.y-sy)**2 < (NODE_PX+6)**2) return n;
    }
    return null;
  }

  function findMidBeamSnap(wx, wy) {
    const { beams, nodes } = getState();
    const nMap = new Map(nodes.map(n=>[n.id,n]));
    let best=null, bestD=Infinity;
    for (const b of beams) {
      const ni=nMap.get(b.startNodeId), nj=nMap.get(b.endNodeId);
      if(!ni||!nj) continue;
      const dx=nj.x-ni.x, dy=nj.y-ni.y, L2=dx*dx+dy*dy;
      if(L2<1) continue;
      const t=Math.max(0,Math.min(1,((wx-ni.x)*dx+(wy-ni.y)*dy)/L2));
      if(t<0.05||t>0.95) continue;
      const cx=ni.x+t*dx, cy=ni.y+t*dy;
      const dpx=Math.sqrt((wx-cx)**2+(wy-cy)**2)*zoom;
      if(dpx<SNAP_PX*2&&dpx<bestD){ bestD=dpx; best={beamId:b.id,t,wx:cx,wy:cy}; }
    }
    return best;
  }

  function findBeamAt(sx, sy) {
    const { beams, nodes } = getState();
    const nMap = new Map(nodes.map(n=>[n.id,n]));
    for (const b of beams) {
      const ni=nMap.get(b.startNodeId), nj=nMap.get(b.endNodeId);
      if(!ni||!nj) continue;
      const si=w2s(ni.x,ni.y), sj=w2s(nj.x,nj.y);
      const dx=sj.x-si.x, dy=sj.y-si.y, L2=dx*dx+dy*dy;
      if(L2<1) continue;
      const t=Math.max(0,Math.min(1,((sx-si.x)*dx+(sy-si.y)*dy)/L2));
      const cx=si.x+t*dx, cy=si.y+t*dy;
      if((cx-sx)**2+(cy-sy)**2 < BEAM_HIT**2) return b;
    }
    return null;
  }

  // ——— Force hit-test helper ———
  function hitTestForce(sx, sy) {
    for (const h of forceHitAreas)
      if ((sx-h.sx)**2+(sy-h.sy)**2 < h.r**2) return h;
    return null;
  }

  // ——— Intersection snaps ———
  function findIntersectionSnaps(x1,y1,x2,y2) {
    const snaps=[];
    const {beams,nodes}=getState();
    const nMap=new Map(nodes.map(n=>[n.id,n]));
    const dx1=x2-x1, dy1=y2-y1;
    if(Math.hypot(dx1,dy1)<1) return snaps;
    for(const b of beams){
      const ni=nMap.get(b.startNodeId), nj=nMap.get(b.endNodeId);
      if(!ni||!nj) continue;
      const dx2=nj.x-ni.x, dy2=nj.y-ni.y;
      const det=-dx1*dy2+dx2*dy1;
      if(Math.abs(det)<1e-9) continue;
      const rx=ni.x-x1, ry=ni.y-y1;
      const t=(-dy2*rx+dx2*ry)/det;
      const s=(-dy1*rx+dx1*ry)/det;
      if(s<0.02||s>0.98) continue; // must be ON the existing beam (not at endpoints)
      const wx=x1+t*dx1, wy=y1+t*dy1;
      const sm=w2s(x2,y2), si=w2s(wx,wy);
      const dist=Math.hypot(sm.x-si.x,sm.y-si.y);
      snaps.push({beamId:b.id, s, wx, wy, dist});
    }
    snaps.sort((a,b)=>a.dist-b.dist);
    return snaps;
  }

  // ——— Events ———
  svgEl.addEventListener('wheel', e => {
    e.preventDefault();
    const {sx,sy}=getXY(e);
    const wB=s2w(sx,sy);
    const f=e.deltaY<0?1.15:1/1.15;
    zoom=Math.max(0.005,Math.min(20,zoom*f));
    panX=sx-wB.x*zoom; panY=sy+wB.y*zoom;
    setWorldTransform(); render();
  },{passive:false});

  svgEl.addEventListener('mousedown', e => {
    if(e.button===1){ panning=true; panSX=e.clientX; panSY=e.clientY; panOX=panX; panOY=panY; e.preventDefault(); return; }
    if(e.button!==0) return;
    const {sx,sy}=getXY(e);
    const raw=s2w(sx,sy);
    const snapped=snapW(raw.x,raw.y);

    // Check force drag FIRST (works in select or any mode)
    const fHit = hitTestForce(sx, sy);
    if (fHit) {
      const wx = raw.x, wy = raw.y;
      const dx = fHit.njx - fHit.nix, dy = fHit.njy - fHit.niy;
      const L2 = dx*dx+dy*dy;
      const t = L2>0 ? ((wx-fHit.nix)*dx+(wy-fHit.niy)*dy)/L2 : 0;
      const xAlongBeam = Math.max(0, Math.min(1, t)) * fHit.beamLen;
      forceDrag = { ...fHit, dragOffset: 0 };
      if (fHit.type === 'udl') {
        const { beams } = getState();
        const seg = beams.find(b=>b.id===fHit.beamId);
        const ld = seg && seg.loads.find(l=>l.id===fHit.loadId);
        forceDrag.dragOffset = xAlongBeam - (ld ? (ld.x1??0) : 0);
        forceDrag.origSpan = ld ? ((ld.x2??fHit.beamLen)-(ld.x1??0)) : fHit.beamLen;
      } else {
        // For point/moment: dragOffset is the t-offset from the hit position
        const { beams } = getState();
        const seg = beams.find(b=>b.id===fHit.beamId);
        const ld = seg && seg.loads.find(l=>l.id===fHit.loadId);
        forceDrag.dragOffset = xAlongBeam - (ld ? ((ld.pos??0.5)*fHit.beamLen) : xAlongBeam);
      }
      return;
    }

    if(tool==='select'){
      const n=findNodeAt(sx,sy);
      if(n){ dragNode={id:n.id,origX:n.x,origY:n.y,startRaw:raw}; return; }
      // Click on beam → select it
      const b=findBeamAt(sx,sy);
      if(b){
        selectedBeamIds=new Set([b.id]);
        onSelectBeam&&onSelectBeam(b.id);
        render(); return;
      }
      // Click on empty canvas → deselect
      selectedBeamIds=new Set();
      onSelectBeam&&onSelectBeam(null);
      render(); return;
    }

    if(tool==='add-beam'){
      let clickedNodeId=null, clickedWx=snapped.x, clickedWy=snapped.y;
      if(hoverSnap){
        const newId=onSplitAndConnect(hoverSnap.beamId, hoverSnap.t);
        if(newId!=null){ clickedNodeId=newId; clickedWx=hoverSnap.wx; clickedWy=hoverSnap.wy; }
      } else if(!hoverSnap && hoverIntersectionSnap) {
        clickedWx=hoverIntersectionSnap.wx;
        clickedWy=hoverIntersectionSnap.wy;
        // clickedNodeId stays null — addBeamByCoords will snap to beam at that position
      } else {
        const n=findNodeAt(sx,sy);
        if(n){ clickedNodeId=n.id; clickedWx=n.x; clickedWy=n.y; }
      }
      if(drawStart===null){
        drawStart={ nodeId:clickedNodeId, wx:clickedWx, wy:clickedWy };
      } else {
        onAddBeam(drawStart.nodeId, drawStart.wx, drawStart.wy, clickedNodeId, clickedWx, clickedWy);
        drawStart=null;
      }
      return;
    }

    if(tool==='add-pin'||tool==='add-roller'||tool==='add-fixed'){
      const n=findNodeAt(sx,sy);
      if(n) onAddSupport(n.id, tool.replace('add-',''));
      return;
    }

    if(tool==='delete'){
      const n=findNodeAt(sx,sy);
      if(n){ onDeleteElement('node',n.id); return; }
      const b=findBeamAt(sx,sy);
      if(b) onDeleteElement('beam',b.id);
      return;
    }
  });

  svgEl.addEventListener('mousemove', e => {
    if(panning){ panX=panOX+(e.clientX-panSX); panY=panOY+(e.clientY-panSY); setWorldTransform(); render(); return; }
    const {sx,sy}=getXY(e);
    const raw=s2w(sx,sy);
    mouseW=snapW(raw.x,raw.y);

    // Handle force drag
    if (forceDrag) {
      const wx=raw.x, wy=raw.y;
      const dx=forceDrag.njx-forceDrag.nix, dy=forceDrag.njy-forceDrag.niy;
      const L2=dx*dx+dy*dy; if(L2<1) return;
      const t=Math.max(0,Math.min(1,((wx-forceDrag.nix)*dx+(wy-forceDrag.niy)*dy)/L2));
      if (forceDrag.type==='point'||forceDrag.type==='moment') {
        onMoveLoad&&onMoveLoad(forceDrag.beamId, forceDrag.loadId, 'pos', t);
      } else if (forceDrag.type==='udl') {
        const x=t*forceDrag.beamLen;
        const newX1=Math.max(0, x-forceDrag.dragOffset);
        const newX2=Math.min(forceDrag.beamLen, newX1+forceDrag.origSpan);
        const adjX1=newX2===forceDrag.beamLen?Math.max(0,newX2-forceDrag.origSpan):newX1;
        onMoveLoad&&onMoveLoad(forceDrag.beamId, forceDrag.loadId, 'x1', adjX1);
        onMoveLoad&&onMoveLoad(forceDrag.beamId, forceDrag.loadId, 'x2', adjX1+forceDrag.origSpan);
      }
      render(); return;
    }

    if(dragNode){
      const dx=raw.x-dragNode.startRaw.x, dy=raw.y-dragNode.startRaw.y;
      const sn=snapW(dragNode.origX+dx,dragNode.origY+dy);
      onMoveNode(dragNode.id,sn.x,sn.y);
      return;
    }
    hoverSnap=(tool==='add-beam')?findMidBeamSnap(raw.x,raw.y):null;

    // Compute intersection snaps when drawing
    if(tool==='add-beam'&&drawStart){
      const iSnaps=findIntersectionSnaps(drawStart.wx,drawStart.wy,mouseW.x,mouseW.y);
      hoverIntersectionSnap = iSnaps.length>0&&iSnaps[0].dist<SNAP_PX*2 ? iSnaps[0] : null;
      _allIntersectionSnaps = iSnaps.filter(s=>s.dist>SNAP_PX*2);
    } else {
      hoverIntersectionSnap=null;
      _allIntersectionSnaps=[];
    }

    render();
  });

  svgEl.addEventListener('mouseup', e => {
    if(e.button===1){ panning=false; return; }
    if(forceDrag) { forceDrag=null; return; }
    if(dragNode) dragNode=null;
  });

  svgEl.addEventListener('dblclick', ()=>{ drawStart=null; render(); });
  svgEl.addEventListener('contextmenu', e=>{ e.preventDefault(); drawStart=null; render(); });

  // ——— Clear helpers ———
  function clearLayer(l){ while(l.firstChild) l.removeChild(l.firstChild); }

  // ——— Grid ———
  function renderGrid(){
    clearLayer(lGrid);
    if(!gridSpacing) return;
    const W=svgEl.clientWidth||800, H=svgEl.clientHeight||600;
    const tl=s2w(0,0), br=s2w(W,H);
    const x0=Math.floor(Math.min(tl.x,br.x)/gridSpacing)*gridSpacing;
    const x1=Math.ceil (Math.max(tl.x,br.x)/gridSpacing)*gridSpacing;
    const y0=Math.floor(Math.min(tl.y,br.y)/gridSpacing)*gridSpacing;
    const y1=Math.ceil (Math.max(tl.y,br.y)/gridSpacing)*gridSpacing;
    const w=1/zoom;
    for(let gx=x0;gx<=x1;gx+=gridSpacing) lGrid.appendChild(mk('line',{x1:gx,y1:y0,x2:gx,y2:y1,stroke:'#1a1e2e','stroke-width':w}));
    for(let gy=y0;gy<=y1;gy+=gridSpacing) lGrid.appendChild(mk('line',{x1:x0,y1:gy,x2:x1,y2:gy,stroke:'#1a1e2e','stroke-width':w}));
  }

  // ——— Beams + moment diagram + displaced shape ———
  function renderBeams(){
    clearLayer(lBeams); clearLayer(lRes);
    const {beams,nodes,results}=getState();
    const nMap=new Map(nodes.map(n=>[n.id,n]));
    const mrMap=results?new Map(results.memberResults.map(m=>[m.id,m])):new Map();
    const maxN=mrMap.size?Math.max(...[...mrMap.values()].map(m=>Math.abs(m.N)),0.01):1;
    const lw2=lw()*2.2;
    const hr=lw()*6;   // hinge pin radius in world units

    let dScale=0;
    if(results&&results.maxDisp>1e-6){
      const xs=nodes.map(n=>n.x), ys=nodes.map(n=>n.y);
      const sz=Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys),1000);
      dScale=(sz*0.06)/results.maxDisp;
    }

    for(const beam of beams){
      const ni=nMap.get(beam.startNodeId), nj=nMap.get(beam.endNodeId);
      if(!ni||!nj) continue;
      const mr=mrMap.get(beam.id);
      const isSel=selectedBeamIds.has(beam.id);

      // Beam axis vector
      const dx=nj.x-ni.x, dy=nj.y-ni.y, bLen=Math.sqrt(dx*dx+dy*dy)||1;
      const ux=dx/bLen, uy=dy/bLen;
      const px=-uy, py=ux; // perpendicular unit vector

      // Shorten beam endpoints at hinge ends (beam ends before the pin circle)
      const gap = hr + lw()*1.5;
      const bx1 = beam.startConn==='hinge' ? ni.x+ux*gap : ni.x;
      const by1 = beam.startConn==='hinge' ? ni.y+uy*gap : ni.y;
      const bx2 = beam.endConn  ==='hinge' ? nj.x-ux*gap : nj.x;
      const by2 = beam.endConn  ==='hinge' ? nj.y-uy*gap : nj.y;

      // Color from axial force
      let stroke='#4b5680';
      if(mr&&Math.abs(mr.N)>10){
        const ratio=Math.min(1,Math.abs(mr.N)/maxN);
        stroke=mr.N>0
          ?`rgb(${Math.round(79+40*ratio)},${Math.round(142-80*ratio)},247)`
          :`rgb(242,${Math.round(95-40*ratio)},${Math.round(92-40*ratio)})`;
      }
      if(isSel) stroke='#ffb347';

      // Selected glow behind beam
      if(isSel){
        lBeams.appendChild(mk('line',{x1:bx1,y1:by1,x2:bx2,y2:by2,
          stroke:'#ffb347',opacity:'0.3','stroke-width':lw()*10,'stroke-linecap':'round'}));
      }

      // Beam line
      lBeams.appendChild(mk('line',{x1:bx1,y1:by1,x2:bx2,y2:by2,
        stroke,'stroke-width':lw2,'stroke-linecap':'round'}));

      // ── Rigid end markers: double perpendicular bracket ──
      // Drawn at the beam end point (at node, not at gap boundary)
      const bw = lw()*4.5;
      function addRigidBracket(ex, ey) {
        // Short perpendicular bar
        lBeams.appendChild(mk('line',{x1:ex+px*bw,y1:ey+py*bw,x2:ex-px*bw,y2:ey-py*bw,
          stroke:'#5a6898','stroke-width':lw()*3,'stroke-linecap':'square'}));
        // Thin offset line (makes it look like a bracket)
        const eo=lw()*1.8;
        lBeams.appendChild(mk('line',{x1:ex+px*bw-ux*eo,y1:ey+py*bw-uy*eo,x2:ex-px*bw-ux*eo,y2:ey-py*bw-uy*eo,
          stroke:'#3a4470','stroke-width':lw()*1.5,'stroke-linecap':'square'}));
      }
      if(beam.startConn==='rigid') addRigidBracket(ni.x, ni.y);
      if(beam.endConn  ==='rigid') addRigidBracket(nj.x, nj.y);

      // ── Hinge pin symbols: open circle with center dot ──
      // Drawn on top so they cover beam line ends
      function addHingePin(cx, cy) {
        // Outer ring (open circle = pin)
        lBeams.appendChild(mk('circle',{cx,cy,r:hr,
          fill:'#0f1117',stroke:'#ffb347','stroke-width':lw()*2}));
        // Center pin dot
        lBeams.appendChild(mk('circle',{cx,cy,r:hr*0.30,
          fill:'#ffb347',stroke:'none'}));
      }
      if(beam.startConn==='hinge') addHingePin(ni.x, ni.y);
      if(beam.endConn  ==='hinge') addHingePin(nj.x, nj.y);

      // ── Bending moment diagram ──
      if(mr&&results.maxMoment>0.01){
        const sc=(bLen*0.28)/results.maxMoment;
        const offI=mr.Mi*sc, offJ=-mr.Mj*sc;
        const pts=[`${ni.x},${ni.y}`,
          `${ni.x+px*offI},${ni.y+py*offI}`,
          `${nj.x+px*offJ},${nj.y+py*offJ}`,
          `${nj.x},${nj.y}`].join(' ');
        lRes.appendChild(mk('polygon',{points:pts,
          fill:'rgba(79,142,247,0.12)',stroke:'#4f8ef7','stroke-width':lw()*0.5}));
      }

      // ── Displaced shape (cubic Hermite, sampled) ──
      if(dScale>0&&results.nodeIdx){
        const ii=results.nodeIdx.get(beam.startNodeId), ij=results.nodeIdx.get(beam.endNodeId);
        if(ii!==undefined&&ij!==undefined){
          const dis=results.displacements;
          // Build a sampled polyline along the beam
          const NS=12;
          const pts=[];
          for(let k=0;k<=NS;k++){
            const t=k/NS;
            const ux_d = (1-t)*dis[3*ii]   + t*dis[3*ij];
            const uy_d = (1-t)*dis[3*ii+1] + t*dis[3*ij+1];
            const wx = ni.x + t*dx + ux_d*dScale;
            const wy = ni.y + t*dy + uy_d*dScale;
            pts.push(`${wx},${wy}`);
          }
          lRes.appendChild(mk('polyline',{points:pts.join(' '),
            fill:'none',stroke:'#a78bfa','stroke-width':lw()*0.9,
            'stroke-dasharray':`${lw()*10},${lw()*5}`}));
        }
      }
    }
  }

  // ——— Supports ———
  function renderSupports(){
    clearLayer(lSups);
    const {supports,nodes}=getState();
    const nMap=new Map(nodes.map(n=>[n.id,n]));
    const sz=lw()*12;

    for(const sup of supports){
      const n=nMap.get(sup.nodeId); if(!n) continue;
      const g=mk('g');
      const ang=sup.angle||0;

      if(sup.type==='pin'){
        const pts=`${n.x},${n.y} ${n.x-sz},${n.y-sz*1.5} ${n.x+sz},${n.y-sz*1.5}`;
        g.appendChild(mk('polygon',{points:pts,fill:'none',stroke:'#3ecf8e','stroke-width':lw()}));
        g.appendChild(mk('line',{x1:n.x-sz*1.3,y1:n.y-sz*1.8,x2:n.x+sz*1.3,y2:n.y-sz*1.8,stroke:'#3ecf8e','stroke-width':lw()}));
        for(let d=-1;d<=1;d++) g.appendChild(mk('line',{x1:n.x+d*sz*0.65,y1:n.y-sz*1.8,x2:n.x+d*sz*0.65-sz*0.3,y2:n.y-sz*2.5,stroke:'#3ecf8e','stroke-width':lw()*0.55}));
        lSups.appendChild(g);
      } else if(sup.type==='roller'){
        const gg=mk('g',{transform:`rotate(${-ang},${n.x},${n.y})`});
        const r2=sz*0.65;
        gg.appendChild(mk('circle',{cx:n.x,cy:n.y-r2-sz*0.3,r:r2,fill:'none',stroke:'#3ecf8e','stroke-width':lw()}));
        gg.appendChild(mk('line',{x1:n.x-sz*1.3,y1:n.y-sz*2.1,x2:n.x+sz*1.3,y2:n.y-sz*2.1,stroke:'#3ecf8e','stroke-width':lw()}));
        for(let d=-1;d<=1;d++) gg.appendChild(mk('line',{x1:n.x+d*sz*0.65,y1:n.y-sz*2.1,x2:n.x+d*sz*0.65-sz*0.3,y2:n.y-sz*2.8,stroke:'#3ecf8e','stroke-width':lw()*0.55}));
        lSups.appendChild(gg);
      } else if(sup.type==='fixed'){
        const hw=sz*1.5;
        g.appendChild(mk('rect',{x:n.x-hw,y:n.y-sz*1.8,width:hw*2,height:sz*0.9,fill:'#1a2a1a',stroke:'#3ecf8e','stroke-width':lw()}));
        for(let d=-2;d<=2;d++) g.appendChild(mk('line',{x1:n.x+d*sz*0.5,y1:n.y-sz*0.9,x2:n.x+d*sz*0.5-sz*0.3,y2:n.y-sz*2,stroke:'#3ecf8e','stroke-width':lw()*0.55}));
        g.appendChild(mk('line',{x1:n.x,y1:n.y,x2:n.x,y2:n.y-sz*0.9,stroke:'#3ecf8e','stroke-width':lw()}));
        lSups.appendChild(g);
      }
    }
  }

  // ——— Beam loads (drawn in screen space — no world transform issues) ———
  function arrow(x1,y1,x2,y2,color,sw){
    // Line
    lLoads.appendChild(mk('line',{x1,y1,x2,y2,stroke:color,'stroke-width':sw,'pointer-events':'none'}));
    // Arrowhead polygon at (x2,y2) pointing from (x1,y1)→(x2,y2)
    const ex=x2-x1, ey=y2-y1, el=Math.sqrt(ex*ex+ey*ey)||1;
    const ux=ex/el, uy=ey/el;   // unit vector along arrow
    const nx=-uy,   ny=ux;       // perpendicular
    const ah=8, aw=4;
    lLoads.appendChild(mk('polygon',{
      points:`${x2-ux*ah+nx*aw},${y2-uy*ah+ny*aw} ${x2-ux*ah-nx*aw},${y2-uy*ah-ny*aw} ${x2},${y2}`,
      fill:color,stroke:'none','pointer-events':'none'}));
  }

  function renderBeamLoads(){
    clearLayer(lLoads);
    forceHitAreas = []; // clear hit areas
    const {beams,nodes}=getState();
    const nMap=new Map(nodes.map(n=>[n.id,n]));

    const C_LOAD = '#ffb347';
    const C_MOM  = '#ff9966';
    const MOM_R  = 22;

    // Find max magnitudes for proportional scaling
    let maxW=1, maxF=1;
    for(const beam of beams) for(const ld of (beam.loads||[])){
      if(ld.type==='udl')   maxW=Math.max(maxW,Math.abs(ld.w||0));
      if(ld.type==='point') maxF=Math.max(maxF,Math.sqrt((ld.Fx||0)**2+(ld.Fy||0)**2));
    }

    for(const beam of beams){
      const ni=nMap.get(beam.startNodeId), nj=nMap.get(beam.endNodeId);
      if(!ni||!nj||!beam.loads||!beam.loads.length) continue;
      const wdx=nj.x-ni.x, wdy=nj.y-ni.y;
      const wL=Math.sqrt(wdx*wdx+wdy*wdy); if(wL<1) continue;

      const si=w2s(ni.x,ni.y), sj=w2s(nj.x,nj.y);
      const sdx=sj.x-si.x, sdy=sj.y-si.y;
      const sLen=Math.sqrt(sdx*sdx+sdy*sdy)||1;

      // Common beam geometry for hit areas
      const beamGeom = {
        nix: ni.x, niy: ni.y, njx: nj.x, njy: nj.y, beamLen: wL
      };

      for(const ld of beam.loads){
        // Check if this load is being dragged (for highlight)
        const isDragging = forceDrag && forceDrag.beamId === beam.id && forceDrag.loadId === ld.id;
        const loadColor = isDragging ? '#fff' : C_LOAD;
        const momColor  = isDragging ? '#fff' : C_MOM;

        if(ld.type==='udl'){
          const w=ld.w||0; if(Math.abs(w)<1e-9) continue;
          const a=(ld.x1!=null?ld.x1:0)/wL;
          const b=(ld.x2!=null?ld.x2:wL)/wL;
          // Scale arrow height by magnitude (40%–100% of 52px)
          const ARROW_PX = 30 + 22 * Math.min(1, Math.abs(w)/maxW);
          const SW = 1.5 + 0.5 * Math.min(1, Math.abs(w)/maxW);
          const N=Math.max(3, Math.round((b-a)*sLen/28)+1);
          const tailPts=[];
          const dirY = w>0 ? -1 : 1;
          for(let k=0;k<N;k++){
            const t=a+(b-a)*k/(N-1);
            const tx=si.x+t*sdx, ty=si.y+t*sdy;
            const hx=tx, hy=ty+dirY*ARROW_PX;
            arrow(hx,hy,tx,ty,loadColor,SW);
            tailPts.push(`${hx},${hy}`);
          }
          lLoads.appendChild(mk('polyline',{points:tailPts.join(' '),fill:'none',
            stroke:loadColor,'stroke-width':SW*0.7,'pointer-events':'none'}));
          // Value label at midpoint of UDL cap
          const midT=(a+b)/2;
          const lx=si.x+midT*sdx, ly=si.y+midT*sdy+dirY*ARROW_PX - dirY*4;
          const lbl=mk('text',{x:lx,y:ly,fill:loadColor,'font-size':'10',
            'text-anchor':'middle','pointer-events':'none'});
          lbl.textContent=`${Math.abs(w).toFixed(1)} N/mm`;
          lLoads.appendChild(lbl);

          // Hit area at midpoint of cap line
          const capX = si.x+midT*sdx;
          const capY = si.y+midT*sdy+dirY*ARROW_PX;
          forceHitAreas.push({
            beamId: beam.id, loadId: ld.id, type: 'udl',
            sx: capX, sy: capY, r: 18,
            ...beamGeom,
            origSpan: (ld.x2??wL)-(ld.x1??0)
          });

        } else if(ld.type==='point'){
          const Fx=ld.Fx||0, Fy=ld.Fy||0;
          const F=Math.sqrt(Fx*Fx+Fy*Fy); if(F<1e-9) continue;
          // Scale arrow length by magnitude (44–70px)
          const ARROW_PX = 38 + 30 * Math.min(1, F/maxF);
          const SW = 1.8 + 0.7 * Math.min(1, F/maxF);
          const t=(ld.pos!=null?ld.pos:0.5);
          const tx=si.x+t*sdx, ty=si.y+t*sdy;
          const sx_dir=Fx/F, sy_dir=-Fy/F;
          const tailX=tx-sx_dir*ARROW_PX, tailY=ty-sy_dir*ARROW_PX;
          arrow(tailX, tailY, tx, ty, loadColor, SW);
          // Value + angle label alongside the arrow
          const ang = Math.round(Math.atan2(Fy, Fx)*180/Math.PI);
          const Fkn = (F/1000).toFixed(1);
          const lbl=mk('text',{
            x: tailX + (-sy_dir)*12,
            y: tailY + ( sx_dir)*12,
            fill:loadColor,'font-size':'10','text-anchor':'middle','pointer-events':'none'});
          lbl.textContent=`${Fkn} kN`;
          lLoads.appendChild(lbl);

          // Hit area at arrowhead tip
          forceHitAreas.push({
            beamId: beam.id, loadId: ld.id, type: 'point',
            sx: tx, sy: ty, r: 14,
            ...beamGeom
          });

        } else if(ld.type==='moment'){
          const M=ld.M||0; if(Math.abs(M)<1e-9) continue;
          const t=(ld.pos!=null?ld.pos:0.5);
          const cx=si.x+t*sdx, cy=si.y+t*sdy;
          const r=MOM_R;
          const sweep=M>0?0:1;
          const d=`M ${cx+r} ${cy} A ${r} ${r} 0 0 ${sweep} ${cx} ${cy-r}`;
          lLoads.appendChild(mk('path',{d,fill:'none',stroke:momColor,
            'stroke-width':2,'pointer-events':'none'}));
          const sign=sweep?-1:1;
          lLoads.appendChild(mk('polygon',{
            points:`${cx-sign*8},${cy-r-4} ${cx-sign*8},${cy-r+4} ${cx},${cy-r}`,
            fill:momColor,stroke:'none','pointer-events':'none'}));
          const lbl=mk('text',{x:cx+r+5,y:cy+4,fill:momColor,'font-size':'10',
            'pointer-events':'none'});
          lbl.textContent=`${(M/1e6).toFixed(1)} kN·m`;
          lLoads.appendChild(lbl);

          // Hit area at center of moment symbol
          forceHitAreas.push({
            beamId: beam.id, loadId: ld.id, type: 'moment',
            sx: cx, sy: cy, r: MOM_R+8,
            ...beamGeom
          });
        }
      }
    }
  }

  // ——— Nodes + Labels ———
  function renderNodes(){
    clearLayer(lNodes); clearLayer(lLabels);
    const {nodes,beams}=getState();
    const r=NODE_PX/zoom;

    nodes.forEach((n,i)=>{
      lNodes.appendChild(mk('circle',{cx:n.x,cy:n.y,r,fill:'#1e2d5a',stroke:'#4f8ef7','stroke-width':lw()}));
      const sc=w2s(n.x,n.y);
      const t=mk('text',{x:sc.x,y:sc.y-NODE_PX-5,fill:'#6b7bb0','font-size':'11',
        'text-anchor':'middle','dominant-baseline':'auto','pointer-events':'none'});
      t.textContent=`N${i+1}`;
      lLabels.appendChild(t);
    });

    // ── Logical beam labels (one label per logical group, at midpoint of full span) ──
    const nMap=new Map(nodes.map(n=>[n.id,n]));
    // Count beams per node (to detect external junctions)
    const nodeBeamCount=new Map();
    beams.forEach(b=>{
      nodeBeamCount.set(b.startNodeId,(nodeBeamCount.get(b.startNodeId)||0)+1);
      nodeBeamCount.set(b.endNodeId,  (nodeBeamCount.get(b.endNodeId)  ||0)+1);
    });

    // Group beams by logicalId — build ordered logical groups
    const logicalGroups=new Map();
    beams.forEach(b=>{
      const lid=b.logicalId||b.id;
      if(!logicalGroups.has(lid)) logicalGroups.set(lid,[]);
      logicalGroups.get(lid).push(b);
    });

    // Build sorted logical beam index for display numbering (B1, B2, ...)
    const logicalIdList=[...logicalGroups.keys()];

    logicalGroups.forEach((segs, lid)=>{
      // Collect all node positions in this logical group
      const allNodes=new Set();
      segs.forEach(s=>{ allNodes.add(s.startNodeId); allNodes.add(s.endNodeId); });
      const allPts=[...allNodes].map(id=>nMap.get(id)).filter(Boolean);
      if(!allPts.length) return;

      // Label position: midpoint of bounding box of all nodes in this logical beam
      const mx=(Math.min(...allPts.map(p=>p.x))+Math.max(...allPts.map(p=>p.x)))/2;
      const my=(Math.min(...allPts.map(p=>p.y))+Math.max(...allPts.map(p=>p.y)))/2;
      const sc=w2s(mx,my);

      const lIdx=logicalIdList.indexOf(lid);
      const isSel=segs.some(s=>selectedBeamIds.has(s.id));
      const lbl=mk('text',{x:sc.x,y:sc.y-11,
        fill:isSel?'#ffb347':'#4a5580','font-size':'11','font-weight':'600',
        'text-anchor':'middle','dominant-baseline':'auto','pointer-events':'none'});
      lbl.textContent=`B${lIdx+1}`;
      lLabels.appendChild(lbl);
    });

    // ── Hinge labels at EXTERNAL connections (not internal split junctions) ──
    beams.forEach(b=>{
      const ni=nMap.get(b.startNodeId), nj=nMap.get(b.endNodeId);
      if(!ni||!nj) return;
      const wdx=nj.x-ni.x, wdy=nj.y-ni.y, wL=Math.sqrt(wdx*wdx+wdy*wdy);
      if(wL<1) return;

      // Only show hinge H labels at nodes that are EXTERNAL (cross-beam junctions)
      // Internal split nodes have exactly 2 beams sharing them with same logicalId
      [[ni, b.startConn],[nj, b.endConn]].forEach(([pt, conn])=>{
        if(conn!=='hinge') return;
        // Check if this is a true hinge (not an internal split point)
        const nodeId=pt===ni?b.startNodeId:b.endNodeId;
        const beamsAtNode=beams.filter(bb=>bb.startNodeId===nodeId||bb.endNodeId===nodeId);
        const logicalIds=new Set(beamsAtNode.map(bb=>bb.logicalId||bb.id));
        if(logicalIds.size<2&&beamsAtNode.length>1) return; // internal split, skip
        // Perpendicular offset for label
        const s0=w2s(pt.x,pt.y);
        const sd=w2s(ni.x+wdx*0.5,ni.y+wdy*0.5);
        const sdx2=sd.x-s0.x, sdy2=sd.y-s0.y, sLen2=Math.sqrt(sdx2*sdx2+sdy2*sdy2)||1;
        const ox=(-sdy2/sLen2)*12, oy=(sdx2/sLen2)*12;
        const hlbl=mk('text',{x:s0.x+ox,y:s0.y+oy,
          fill:'#f9d94e','font-size':'11','font-weight':'800',
          'text-anchor':'middle','dominant-baseline':'middle','pointer-events':'none'});
        hlbl.textContent='H';
        lLabels.appendChild(hlbl);
      });
    });
  }

  // ——— Rubber band + snap indicator ———
  function renderRubber(){
    clearLayer(lRubber);
    if(drawStart){
      const ex = hoverIntersectionSnap ? hoverIntersectionSnap.wx : (hoverSnap?hoverSnap.wx:mouseW.x);
      const ey = hoverIntersectionSnap ? hoverIntersectionSnap.wy : (hoverSnap?hoverSnap.wy:mouseW.y);
      lRubber.appendChild(mk('line',{x1:drawStart.wx,y1:drawStart.wy,x2:ex,y2:ey,
        stroke:'#ffb347','stroke-width':lw(),'stroke-dasharray':`${lw()*8},${lw()*4}`}));

      // Show all beam intersection indicators along the rubber band
      for(const sn of (_allIntersectionSnaps||[])){
        const sc=w2s(sn.wx,sn.wy);
        const d=8; // diamond half-size px
        lRubber.appendChild(mk('polygon',{
          points:`${sc.x},${sc.y-d} ${sc.x+d},${sc.y} ${sc.x},${sc.y+d} ${sc.x-d},${sc.y}`,
          fill:'rgba(255,179,71,0.15)',stroke:'#ffb347','stroke-width':'1.5','pointer-events':'none'
        }));
      }

      // Show hover intersection snap (bigger, filled)
      if(hoverIntersectionSnap){
        const sc=w2s(hoverIntersectionSnap.wx,hoverIntersectionSnap.wy);
        const d=9;
        lRubber.appendChild(mk('polygon',{
          points:`${sc.x},${sc.y-d} ${sc.x+d},${sc.y} ${sc.x},${sc.y+d} ${sc.x-d},${sc.y}`,
          fill:'rgba(255,179,71,0.5)',stroke:'#ffb347','stroke-width':'2','pointer-events':'none'
        }));
        // Crosshair
        lRubber.appendChild(mk('line',{x1:sc.x-12,y1:sc.y,x2:sc.x+12,y2:sc.y,stroke:'#ffb347','stroke-width':'1','stroke-dasharray':'3,2','pointer-events':'none'}));
        lRubber.appendChild(mk('line',{x1:sc.x,y1:sc.y-12,x2:sc.x,y2:sc.y+12,stroke:'#ffb347','stroke-width':'1','stroke-dasharray':'3,2','pointer-events':'none'}));
      }
    }
    if(hoverSnap){
      lRubber.appendChild(mk('circle',{cx:hoverSnap.wx,cy:hoverSnap.wy,
        r:lw()*5,fill:'rgba(255,179,71,0.7)',stroke:'#ffb347','stroke-width':lw()}));
    }
  }

  // ——— Master render ———
  function render(){
    renderGrid();
    renderBeams();
    renderSupports();
    renderBeamLoads();
    renderNodes();
    renderRubber();
  }

  // ——— Fit to content ———
  function fitToContent(){
    const {nodes}=getState();
    if(!nodes.length) return;
    const W=svgEl.clientWidth||800, H=svgEl.clientHeight||600;
    const xs=nodes.map(n=>n.x), ys=nodes.map(n=>n.y);
    const mnX=Math.min(...xs), mxX=Math.max(...xs);
    const mnY=Math.min(...ys), mxY=Math.max(...ys);
    const pw=Math.max(mxX-mnX,1000), ph=Math.max(mxY-mnY,1000);
    const pad=0.25;
    zoom=Math.min(W/((1+2*pad)*pw), H/((1+2*pad)*ph));
    panX=W/2-((mnX+mxX)/2)*zoom;
    panY=H/2+((mnY+mxY)/2)*zoom;
    setWorldTransform(); render();
  }

  return {
    render, fitToContent,
    setTool(t){ tool=t; drawStart=null; hoverSnap=null; render(); },
    setSnap(en,sp){ snapEnabled=en; gridSpacing=sp||500; render(); },
    setSelectedBeam(id){ selectedBeamIds = id ? new Set([id]) : new Set(); render(); },
    setSelectedBeams(ids){ selectedBeamIds = new Set(ids||[]); render(); },
    cancelDraw(){ drawStart=null; render(); },
  };
}
