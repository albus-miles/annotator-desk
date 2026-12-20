import { gridSegments, normalizeGrid, gridLabelGeometry } from '../src/grid.js';
import { measureBoxRatio } from '../src/box-geometry.js';

// SVG keeps live annotations sharp at any zoom/DPR without allocating a huge
// zoom-sized bitmap. The canvas/export renderer still uses original pixels.
export function createAnnotationOverlay(frame, canvas) {
  const ns = 'http://www.w3.org/2000/svg';
  const node = (tag, attributes = {}, parent = null) => {
    const element = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    parent?.append(element);
    return element;
  };
  const svg = node('svg', { class: 'annotation-overlay', 'aria-hidden': 'true' });
  frame.append(svg);
  const connectors = node('g', {}, svg);
  const markers = node('g', {}, svg);
  const transient = node('g', {}, svg);
  // One group can have several boxes or both halves of a Move. Key by
  // drawing slot and content so a drag leaves all unrelated vectors alone.
  const drawn = [];
  let layoutKey = '', connectorKey = '', transientKey = '';
  const line = (parent, coordinates, color, width = 2, dash = '') => node('line', {
    x1: coordinates[0], y1: coordinates[1], x2: coordinates[2], y2: coordinates[3],
    stroke: color, 'stroke-width': width, 'stroke-dasharray': dash,
    'vector-effect': 'non-scaling-stroke'
  }, parent);
  const box = (parent, rect, color, width = 2, dash = '', fill = 'none') => node('rect', {
    x: rect.x, y: rect.y, width: rect.width, height: rect.height, fill,
    stroke: color, 'stroke-width': width, 'stroke-dasharray': dash, 'vector-effect': 'non-scaling-stroke'
  }, parent);
  function render({ regions, selection, pairs, crop, options, number, activeDivider, measurement, gap, guides=[] }) {
    const scale = Number(canvas.dataset.viewScale) || 1;
    const layout = [canvas.width, canvas.height, scale, canvas.style.left, canvas.style.top, canvas.style.width, canvas.style.height, canvas.hidden].join('|');
    if (layout !== layoutKey) {
      layoutKey = layout;
      Object.assign(svg.style, { left: canvas.style.left, top: canvas.style.top, width: canvas.style.width,
        height: canvas.style.height });
      svg.setAttribute('viewBox', '0 0 ' + canvas.width + ' ' + canvas.height);
    }
    const display = canvas.hidden ? 'none' : '';
    if (svg.style.display !== display) svg.style.display = display;
    function badge(group, shape, color, value) {
      // Allow space for three digits. Stay clear of the handles where possible.
      const w = Math.max(23, 10 + String(value).length * 8);
      const x = Math.min(Math.max(2, canvas.width * scale - w - 2), Math.max(2, shape.x * scale - 1));
      const y = shape.y * scale > 29 ? shape.y * scale - 28 : Math.min(shape.y * scale + 5, Math.max(1, canvas.height * scale - 24));
      const chip = node('g', { class: 'annotation-badge',
        transform: 'translate(' + x / scale + ' ' + y / scale + ') scale(' + 1 / scale + ')' }, group);
      node('rect', { width: w, height: 22, rx: 6, fill: color, stroke: '#fff', 'stroke-width': 1.5 }, chip);
      const text = node('text', { x: w / 2, y: 11.5, fill: '#121317', 'font-family': 'Segoe UI, Arial, sans-serif',
        'font-size': 12, 'font-weight': 750, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, chip);
      text.textContent = value;
    }
    const pairKey = JSON.stringify([scale, pairs]);
    if (pairKey !== connectorKey) {
      connectors.replaceChildren();
      connectorKey = pairKey;
      for (const { start, end } of pairs) {
        const color = '#97a4ff', angle = Math.atan2(end.y - start.y, end.x - start.x), head = 11 / scale;
        line(connectors, [start.x, start.y, end.x, end.y], color, 2, '8 5');
        node('path', { d: `M${end.x} ${end.y} L${end.x - head * Math.cos(angle - Math.PI / 6)} ${end.y - head * Math.sin(angle - Math.PI / 6)} L${end.x - head * Math.cos(angle + Math.PI / 6)} ${end.y - head * Math.sin(angle + Math.PI / 6)} Z`, fill: color }, connectors);
      }
    }
    for (const [index, shape] of regions.entries()) {
      const color = shape.action === 'keep' ? '#ffcd62' : shape.moveRole === 'destination' ? '#7eabff' : '#ff714e';
      const value = number(shape.groupId);
      const divider = activeDivider?.groupId === shape.groupId ? activeDivider : null;
      const key = JSON.stringify([layout, shape, value, options[shape.groupId]?.grid, divider]);
      if (drawn[index]?.key === key) continue;
      const group = node('g', { class: 'annotation-region', 'data-group-id': shape.groupId });
      const border = box(group, shape, shape.treatment === 'highlight' ? '#ffc200' : color,
        2.5, shape.moveRole === 'destination' ? '6 4' : '',
        shape.treatment === 'highlight' ? 'rgba(255,221,62,0.38)' : 'none');
      border.setAttribute('rx', Math.min(4 / scale, shape.width / 6, shape.height / 6));
      if (shape.moveRole !== 'source') {
        const grid = normalizeGrid(options[shape.groupId]?.grid);
        for (const [index, segment] of gridSegments(shape, grid).entries()) {
          const axis = index < grid.columns - 1 ? 'column' : 'row';
          const stopIndex = axis === 'column' ? index : index - grid.columns + 1;
          const active = activeDivider?.groupId === shape.groupId && activeDivider.axis === axis && activeDivider.stopIndex === stopIndex;
          const divider = line(group, segment, active ? '#ffffff' : color, active ? 3 : 2); divider.classList.add('grid-divider');
          divider.setAttribute('data-axis', axis); divider.setAttribute('data-stop-index', stopIndex);
        }
        for(const label of gridLabelGeometry(shape,grid,{scale:Math.max(1,Math.min(canvas.width,canvas.height)/720)})){
          const clipId=`grid-label-${index}-${label.axis}-${label.index}`;
          const clip=node('clipPath',{id:clipId},group);node('rect',{x:label.x,y:label.y,width:label.width,height:label.height},clip);
          const g=node('g',{class:'grid-label'},group);
          node('rect',{x:label.x,y:label.y,width:label.width,height:label.height,rx:2,fill:'#101522','fill-opacity':.92},g);
          const text=node('text',{class:'grid-label-text',x:label.x+label.padding,y:label.y+label.height/2,'dominant-baseline':'central','font-size':label.fontSize,'font-family':'Segoe UI,Arial,sans-serif',fill:'#f0f3ff','clip-path':`url(#${clipId})`},g);text.textContent=label.displayText;
        }
      }
      if (shape.action === 'remove') {
        line(group, [shape.x, shape.y, shape.x + shape.width, shape.y + shape.height], color);
        line(group, [shape.x + shape.width, shape.y, shape.x, shape.y + shape.height], color);
      }
      if (shape.action === 'keep') {
        const text = node('text', { x: shape.x + 8 / scale, y: shape.y + 20 / scale,
          fill: color, 'font-size': 14 / scale, 'font-family': 'sans-serif', 'font-weight': 'bold' }, group);
        text.textContent = 'KEEP';
      }
      badge(group, shape, color, value);
      if (drawn[index]) drawn[index].group.replaceWith(group);
      else markers.append(group);
      drawn[index] = { key, group };
    }
    while (drawn.length > regions.length) drawn.pop().group.remove();
    const next = JSON.stringify([scale, canvas.width, canvas.height, crop, selection, guides, gap, measurement]);
    if (transientKey === next) return;
    transientKey = next;
    transient.replaceChildren();
    if (crop) {
      node('path', { d: `M0 0 H${canvas.width} V${canvas.height} H0 Z M${crop.x} ${crop.y} h${crop.width} v${crop.height} h${-crop.width} Z`,
        fill: 'rgba(5,7,12,0.62)', 'fill-rule': 'evenodd' }, transient);
      box(transient, crop, 'white', 2, '8 5');
    } else for (const shape of selection) {
      const group = node('g', { class: 'annotation-selection' }, transient);
      box(group, shape, '#151a28', 1, '3 5');
      const xs = [shape.x, shape.x + shape.width / 2, shape.x + shape.width];
      const ys = [shape.y, shape.y + shape.height / 2, shape.y + shape.height];
      for (const [i, x] of xs.entries()) for (const [j, y] of ys.entries()) {
        if (i === 1 && j === 1) continue;
        box(group, { x: x - 3.5 / scale, y: y - 3.5 / scale, width: 7 / scale, height: 7 / scale }, shape.boxConstraints?.sizeLocked ? '#87909f' : '#19202c', 1.5, '', shape.boxConstraints?.sizeLocked ? '#c6cbd5' : 'white');
      }
    }
    for(const guide of guides){const l=line(transient,guide.axis==='x'?[guide.value,guide.from,guide.value,guide.to]:[guide.from,guide.value,guide.to,guide.value],'#ffc95e',1,'4 4');l.classList.add('alignment-guide');}
    if(gap){
      const {a,b}=gap;const group=node('g',{class:'gap-measurement'},transient);
      line(group,[a.x,a.y,b.x,b.y],'#35dec5',2);
      line(group,[a.x,a.y,b.x,a.y],'#35dec5',1,'4 4');line(group,[b.x,a.y,b.x,b.y],'#35dec5',1,'4 4');
      for(const point of [a,b])node('circle',{cx:point.x,cy:point.y,r:5/scale,fill:'#101522',stroke:'#35dec5','stroke-width':2,'vector-effect':'non-scaling-stroke'},group);
      const label=`${Math.round(Math.abs(a.x-b.x)*10)/10}px × ${Math.round(Math.abs(a.y-b.y)*10)/10}px`,width=Math.min(canvas.width*scale,label.length*7+16);
      const x=Math.max(0,Math.min((a.x+b.x)/2-width/(2*scale),canvas.width-width/scale)),y=Math.max(0,(a.y+b.y)/2-29/scale);
      node('rect',{x,y,width:width/scale,height:23/scale,rx:4/scale,fill:'#101522'},group);
      const text=node('text',{x:x+8/scale,y:y+16/scale,fill:'#f0f3ff','font-size':11/scale,'font-family':'Consolas,monospace'},group);text.textContent=label;
    }
    const ratio = measurement && measureBoxRatio(measurement);
    if (ratio) {
      const outline = node('g', { class: 'measurement-outline' }, transient);
      box(outline, measurement, '#35dec5', 2, '6 4', 'rgba(53,222,197,0.06)');
      for (const [i, x] of [measurement.x, measurement.x+measurement.width/2, measurement.x+measurement.width].entries()) {
        for (const [j, y] of [measurement.y, measurement.y+measurement.height/2, measurement.y+measurement.height].entries()) {
          if (i===1&&j===1) continue;
          box(outline, {x:x-4.5/scale,y:y-4.5/scale,width:9/scale,height:9/scale}, '#35dec5', 1.5, '', '#101522');
        }
      }
      const label = `${ratio.label} · ${Math.round(measurement.width)} × ${Math.round(measurement.height)} px`;
      const width = label.length * 6.7 + 16;
      if (canvas.width * scale >= width + 8) {
        const x = Math.max(4 / scale, Math.min(measurement.x + measurement.width / 2 - width / (2 * scale), canvas.width - (width + 4) / scale));
        const below = measurement.y + measurement.height + 8 / scale;
        const y = below + 23 / scale <= canvas.height ? below : Math.max(4 / scale, measurement.y + measurement.height - 35 / scale);
        const group = node('g', { class: 'box-ratio-label', transform: `translate(${x} ${y}) scale(${1 / scale})` }, transient);
        node('rect', { width, height: 23, rx: 5, fill: '#101522', stroke: '#69759b', 'stroke-width': 1 }, group);
        const text = node('text', { x: 8, y: 15.5, fill: '#f0f3ff', 'font-family': 'Consolas, monospace', 'font-size': 11 }, group);
        text.textContent = label;
      }
    }
  }
  return { render, hide: () => { svg.style.display = 'none'; } };
}
