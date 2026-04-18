// Cross-section SVG viewer with dimension annotations, centroid marker, and neutral axis

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

export function drawSection(type, dims, props, options = {}) {
  const W = options.width  || 200;
  const H = options.height || 160;
  const showNA       = options.showNA       !== false;
  const showCentroid = options.showCentroid !== false;
  const showDims     = options.showDims     !== false;
  const showStress   = options.showStress   || false;
  const rotation     = options.rotation     || 0; // degrees: 0, 90, 180, 270

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H });
  const defs = svgEl('defs');
  svg.appendChild(defs);

  // All shape content goes into a rotatable group
  // Rotation is about the SVG centre point
  const shapeGroup = svgEl('g', {
    transform: rotation ? `rotate(${rotation}, ${W/2}, ${H/2})` : '',
  });
  svg.appendChild(shapeGroup);

  const sectionColor = '#3a4570';
  const outlineColor = '#c8d0e8';
  const naColor = '#4f8ef7';
  const centroidColor = '#3ecf8e';
  const dimColor = '#8891b0';

  // Helper to draw a dimension line
  function dimLine(x1, y1, x2, y2, label) {
    const g = svgEl('g');
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx*dx + dy*dy);
    if (len < 1) return g;
    const nx = -dy/len * 6, ny = dx/len * 6; // perpendicular offset
    g.appendChild(svgEl('line', { x1: x1+nx, y1: y1+ny, x2: x2+nx, y2: y2+ny, stroke: dimColor, 'stroke-width': '0.75', 'stroke-dasharray': '2,2' }));
    g.appendChild(svgEl('line', { x1, y1, x2: x1+nx*1.5, y2: y1+ny*1.5, stroke: dimColor, 'stroke-width': '0.5' }));
    g.appendChild(svgEl('line', { x1: x2, y1: y2, x2: x2+nx*1.5, y2: y2+ny*1.5, stroke: dimColor, 'stroke-width': '0.5' }));
    const mx = (x1+x2)/2 + nx*2.2, my = (y1+y2)/2 + ny*2.2;
    const txt = svgEl('text', { x: mx, y: my, fill: dimColor, 'font-size': '8', 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
    txt.textContent = label;
    g.appendChild(txt);
    return g;
  }

  // Compute scale to fit section in SVG with padding
  const pad = 30; // padding for dimension annotations
  const availW = W - pad * 2;
  const availH = H - pad * 2;

  // Shorthand: append to the rotatable group
  const sg = shapeGroup;

  if (type === 'rectangle' || type === 'rect') {
    const { b, h } = dims;
    const scale = Math.min(availW / b, availH / h);
    const sw = b * scale, sh = h * scale;
    const ox = (W - sw) / 2, oy = (H - sh) / 2;

    sg.appendChild(svgEl('rect', { x: ox, y: oy, width: sw, height: sh, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5' }));
    if (showNA) sg.appendChild(svgEl('line', { x1: ox-4, y1: oy+sh/2, x2: ox+sw+4, y2: oy+sh/2, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx: ox+sw/2, cy: oy+sh/2, r: '3', fill: centroidColor }));
    if (showDims) {
      sg.appendChild(dimLine(ox, oy+sh+10, ox+sw, oy+sh+10, `b=${b}`));
      sg.appendChild(dimLine(ox+sw+10, oy, ox+sw+10, oy+sh, `h=${h}`));
    }

  } else if (type === 'square') {
    const { a } = dims;
    const scale = Math.min(availW / a, availH / a);
    const sw = a * scale, sh = a * scale;
    const ox = (W - sw) / 2, oy = (H - sh) / 2;

    sg.appendChild(svgEl('rect', { x: ox, y: oy, width: sw, height: sh, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5' }));
    if (showNA) sg.appendChild(svgEl('line', { x1: ox-4, y1: oy+sh/2, x2: ox+sw+4, y2: oy+sh/2, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx: ox+sw/2, cy: oy+sh/2, r: '3', fill: centroidColor }));
    if (showDims) sg.appendChild(dimLine(ox, oy+sh+10, ox+sw, oy+sh+10, `a=${a}`));

  } else if (type === 'circle') {
    const { D } = dims;
    const scale = Math.min(availW / D, availH / D);
    const r = D * scale / 2;
    const cx = W / 2, cy = H / 2;

    sg.appendChild(svgEl('circle', { cx, cy, r, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5' }));
    if (showNA) sg.appendChild(svgEl('line', { x1: cx-r-4, y1: cy, x2: cx+r+4, y2: cy, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx, cy, r: '3', fill: centroidColor }));
    if (showDims) sg.appendChild(dimLine(cx-r, cy+r+10, cx+r, cy+r+10, `D=${D}`));

  } else if (type === 'hollow_circle') {
    const { D, d } = dims;
    const scale = Math.min(availW / D, availH / D);
    const R = D * scale / 2, ri = d * scale / 2;
    const cx = W / 2, cy = H / 2;

    const path = `M ${cx-R} ${cy} A ${R} ${R} 0 1 1 ${cx+R} ${cy} A ${R} ${R} 0 1 1 ${cx-R} ${cy} Z M ${cx-ri} ${cy} A ${ri} ${ri} 0 1 0 ${cx+ri} ${cy} A ${ri} ${ri} 0 1 0 ${cx-ri} ${cy} Z`;
    sg.appendChild(svgEl('path', { d: path, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5', 'fill-rule': 'evenodd' }));
    if (showNA) sg.appendChild(svgEl('line', { x1: cx-R-4, y1: cy, x2: cx+R+4, y2: cy, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx, cy, r: '3', fill: centroidColor }));
    if (showDims) {
      sg.appendChild(dimLine(cx-R, cy+R+10, cx+R, cy+R+10, `D=${D}`));
      sg.appendChild(dimLine(cx-ri, cy-ri-8, cx+ri, cy-ri-8, `d=${d}`));
    }

  } else if (type === 'hollow_rect') {
    const { B, H: sectH, t } = dims;
    const scale = Math.min(availW / B, availH / sectH);
    const sw = B * scale, sh = sectH * scale, tw = t * scale;
    const ox = (W - sw) / 2, oy = (H - sh) / 2;
    const path = `M ${ox} ${oy} h ${sw} v ${sh} h ${-sw} Z M ${ox+tw} ${oy+tw} v ${sh-2*tw} h ${sw-2*tw} v ${-(sh-2*tw)} Z`;
    sg.appendChild(svgEl('path', { d: path, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5', 'fill-rule': 'evenodd' }));
    if (showNA) sg.appendChild(svgEl('line', { x1: ox-4, y1: oy+sh/2, x2: ox+sw+4, y2: oy+sh/2, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx: ox+sw/2, cy: oy+sh/2, r: '3', fill: centroidColor }));
    if (showDims) {
      sg.appendChild(dimLine(ox, oy+sh+10, ox+sw, oy+sh+10, `B=${B}`));
      sg.appendChild(dimLine(ox+sw+10, oy, ox+sw+10, oy+sh, `H=${sectH}`));
      sg.appendChild(dimLine(ox+2, oy+sh/2-5, ox+tw-2, oy+sh/2-5, `t=${t}`));
    }

  } else if (type === 'isection') {
    const { h, bf, tf, tw: tfw } = dims;
    const scale = Math.min(availW / bf, availH / h);
    const sh = h * scale, sbf = bf * scale, stf = tf * scale, stw = tfw * scale;
    const ox = (W - sbf) / 2, oy = (H - sh) / 2;
    const path = [
      `M ${ox} ${oy}`, `h ${sbf}`, `v ${stf}`,
      `h ${-(sbf - stw)/2}`, `v ${sh - 2*stf}`,
      `h ${(sbf - stw)/2}`, `v ${stf}`,
      `h ${-sbf}`, `v ${-stf}`,
      `h ${(sbf - stw)/2}`, `v ${-(sh - 2*stf)}`,
      `h ${-(sbf - stw)/2}`, `Z`
    ].join(' ');
    sg.appendChild(svgEl('path', { d: path, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5' }));
    if (showNA) sg.appendChild(svgEl('line', { x1: ox-4, y1: oy+sh/2, x2: ox+sbf+4, y2: oy+sh/2, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx: ox+sbf/2, cy: oy+sh/2, r: '3', fill: centroidColor }));
    if (showDims) {
      sg.appendChild(dimLine(ox, oy+sh+10, ox+sbf, oy+sh+10, `bf=${bf}`));
      sg.appendChild(dimLine(ox+sbf+8, oy, ox+sbf+8, oy+sh, `h=${h}`));
      sg.appendChild(dimLine(ox+sbf/2-stw/2, oy+stf+2, ox+sbf/2+stw/2, oy+stf+2, `tw=${tfw}`));
      sg.appendChild(dimLine(ox, oy-8, ox+sbf, oy-8, `tf=${tf}`));
    }

  } else if (type === 'uchannel') {
    const { B, H: sectH, t } = dims;
    const scale = Math.min(availW / B, availH / sectH);
    const sw = B * scale, sh = sectH * scale, st = t * scale;
    const ox = (W - sw) / 2, oy = (H - sh) / 2;
    // U-channel: open at top — bottom flange + two side webs
    const path = [
      `M ${ox} ${oy}`, `h ${sw}`, `v ${st}`,
      `h ${-(sw - st)}`, `v ${sh - 2*st}`,
      `h ${sw - st}`, `v ${st}`,
      `h ${-sw}`, `Z`
    ].join(' ');
    sg.appendChild(svgEl('path', { d: path, fill: sectionColor, stroke: outlineColor, 'stroke-width': '1.5' }));
    // Centroid y_bar from bottom; map to SVG coords (SVG y increases downward, bottom = oy+sh)
    const yBar = props && props.y_bar != null ? props.y_bar : sectH / 2;
    const centY = oy + sh * (1 - yBar / sectH);
    if (showNA) sg.appendChild(svgEl('line', { x1: ox-4, y1: centY, x2: ox+sw+4, y2: centY, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '4,2' }));
    if (showCentroid) sg.appendChild(svgEl('circle', { cx: ox+sw/2, cy: centY, r: '3', fill: centroidColor }));
    if (showDims) {
      sg.appendChild(dimLine(ox, oy+sh+10, ox+sw, oy+sh+10, `B=${B}`));
      sg.appendChild(dimLine(ox+sw+8, oy, ox+sw+8, oy+sh, `H=${sectH}`));
      sg.appendChild(dimLine(ox+2, oy+sh-st+2, ox+st-2, oy+sh-st+2, `t=${t}`));
    }
  }

  // Rotation angle label (shown when rotated)
  if (rotation) {
    const rotLbl = svgEl('text', { x: W - 4, y: 12, fill: naColor, 'font-size': '9', 'text-anchor': 'end' });
    rotLbl.textContent = `${rotation}°`;
    svg.appendChild(rotLbl);
  }

  // NA and centroid legend — outside rotation group so text stays readable
  if (showNA || showCentroid) {
    const legendY = H - 10;
    if (showCentroid) {
      const lg = svgEl('g');
      lg.appendChild(svgEl('circle', { cx: 8, cy: legendY, r: '3', fill: centroidColor }));
      const lt = svgEl('text', { x: 14, y: legendY+3, fill: centroidColor, 'font-size': '7.5' });
      lt.textContent = 'Centroid';
      lg.appendChild(lt);
      svg.appendChild(lg);
    }
    if (showNA) {
      const lg = svgEl('g');
      lg.appendChild(svgEl('line', { x1: 75, y1: legendY, x2: 91, y2: legendY, stroke: naColor, 'stroke-width': '1', 'stroke-dasharray': '3,2' }));
      const lt = svgEl('text', { x: 94, y: legendY+3, fill: naColor, 'font-size': '7.5' });
      lt.textContent = 'Neutral Axis';
      lg.appendChild(lt);
      svg.appendChild(lg);
    }
  }

  return svg;
}
