// All coordinates are original screenshot pixels. Callers convert the desired
// screen-pixel snap tolerance by the current view scale before calling.
const EPSILON = 1e-7;
const geometry = rect => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
const finiteRect = rect => rect && ['x','y','width','height'].every(key => Number.isFinite(rect[key])) && rect.width > 0 && rect.height > 0;
const validBounds = bounds => bounds && Number.isFinite(bounds.width) && Number.isFinite(bounds.height) && bounds.width > 0 && bounds.height > 0;
const inside = (rect, bounds) => finiteRect(rect) && rect.x >= -EPSILON && rect.y >= -EPSILON && rect.x + rect.width <= bounds.width + EPSILON && rect.y + rect.height <= bounds.height + EPSILON;
const sameGeometry = (first, second) => ['x','y','width','height'].every(key => Math.abs(first[key] - second[key]) <= EPSILON);

export function rectanglesBounds(rectangles) {
  if (!rectangles?.length || !rectangles.every(finiteRect)) return null;
  const x = Math.min(...rectangles.map(rect => rect.x)), y = Math.min(...rectangles.map(rect => rect.y));
  return { x, y, width: Math.max(...rectangles.map(rect => rect.x + rect.width)) - x,
    height: Math.max(...rectangles.map(rect => rect.y + rect.height)) - y };
}

function result(originals, rectangles, guides = [], error = null) {
  return { rectangles, guides, changed: !error && rectangles.some((rect, index) => !sameGeometry(rect, originals[index])), ...(error ? { error } : {}) };
}

export function alignRectangles(rectangles, action, bounds) {
  const source = Array.isArray(rectangles) ? rectangles : [], output = source.map(rect => ({ ...rect }));
  if (!validBounds(bounds) || !source.length || !source.every(rect => inside(rect, bounds))) return result(source, output, [], 'Select valid boxes inside the screenshot.');
  const selected = source.length === 1 ? { x: 0, y: 0, ...bounds } : rectanglesBounds(source);
  const horizontal = ['left','center','right'].includes(action), vertical = ['top','middle','bottom'].includes(action);
  if (!horizontal && !vertical) return result(source, output, [], 'Unknown alignment action.');
  const position = action === 'left' ? selected.x : action === 'center' ? selected.x + selected.width / 2 : action === 'right' ? selected.x + selected.width :
    action === 'top' ? selected.y : action === 'middle' ? selected.y + selected.height / 2 : selected.y + selected.height;
  for (const rect of output) {
    if (horizontal) rect.x = position - (action === 'right' ? rect.width : action === 'center' ? rect.width / 2 : 0);
    else rect.y = position - (action === 'bottom' ? rect.height : action === 'middle' ? rect.height / 2 : 0);
  }
  if (!output.every(rect => inside(rect, bounds))) return result(source, source.map(rect => ({ ...rect })), [], 'That alignment would place a box outside the screenshot.');
  return result(source, output, [{ axis: horizontal ? 'x' : 'y', value: position, from: 0, to: horizontal ? bounds.height : bounds.width, label: action }]);
}

export function distributeRectangles(rectangles, axis, bounds) {
  const source = Array.isArray(rectangles) ? rectangles : [], output = source.map(rect => ({ ...rect }));
  if (!validBounds(bounds) || source.length < 3 || !source.every(rect => inside(rect, bounds))) return result(source, output, [], 'Select at least three valid boxes to distribute.');
  if (!['x','y','horizontal','vertical'].includes(axis)) return result(source, output, [], 'Unknown distribution direction.');
  const key = ['x','horizontal'].includes(axis) ? 'x' : 'y', size = key === 'x' ? 'width' : 'height', selected = rectanglesBounds(source);
  const ordered = source.map((rect,index) => ({ rect,index })).sort((a,b) => a.rect[key] - b.rect[key] || a.index - b.index);
  const gap = (selected[size] - source.reduce((sum,rect) => sum + rect[size],0)) / (source.length - 1);
  if (gap < -EPSILON) return result(source, output, [], 'There is not enough room between the outer boxes for equal spacing.');
  let position = selected[key];
  for (const { rect,index } of ordered) { output[index][key] = position; position += rect[size] + Math.max(0,gap); }
  if (!output.every(rect => inside(rect,bounds))) return result(source, source.map(rect => ({ ...rect })), [], 'That spacing would place a box outside the screenshot.');
  const guides = ordered.slice(0,-1).map(({ index },i) => {
    const next = output[ordered[i+1].index], rect = output[index];
    return { axis: key === 'x' ? 'y' : 'x', value: key === 'x' ? selected.y + selected.height/2 : selected.x + selected.width/2,
      from: rect[key] + rect[size], to: next[key], label: `${Math.round(Math.max(0,gap)*100)/100} px gap` };
  });
  return result(source, output, guides);
}

function anchors(rect, axis) {
  const start = axis === 'x' ? rect.x : rect.y, size = axis === 'x' ? rect.width : rect.height;
  return [{ value: start, kind: 'edge' }, { value: start + size/2, kind: 'center' }, { value: start + size, kind: 'edge' }];
}

function targets(references, bounds, axis, excludeIds, rect) {
  const extent = axis === 'x' ? bounds.width : bounds.height;
  const values = [{value:0,kind:'edge',label:'screenshot edge'},{value:extent/2,kind:'center',label:'screenshot center'},{value:extent,kind:'edge',label:'screenshot edge'}];
  for (const reference of references || []) {
    if (!inside(reference,bounds) || reference === rect || excludeIds.has(reference.id) || (rect.id !== undefined && reference.id === rect.id)) continue;
    values.push(...anchors(reference,axis).map(anchor => ({...anchor,label:anchor.kind === 'center' ? 'box center' : 'box edge'})));
  }
  return values;
}

function candidates(rect, values, axis, mode, handle, tolerance) {
  const all = anchors(rect,axis), active = mode === 'move' ? all : axis === 'x' ? handle.includes('w') ? [all[0]] : handle.includes('e') ? [all[2]] : [] : handle.includes('n') ? [all[0]] : handle.includes('s') ? [all[2]] : [];
  return active.flatMap(anchor => values.map(target => ({ target, delta: target.value-anchor.value, sameKind: anchor.kind === target.kind })))
    .filter(candidate => Math.abs(candidate.delta) <= tolerance + EPSILON)
    .sort((a,b) => Math.abs(a.delta)-Math.abs(b.delta) || Number(b.sameKind)-Number(a.sameKind));
}

function edge(rect, axis, handle) {
  return axis === 'x' ? (handle.includes('w') ? rect.x : rect.x+rect.width) : handle.includes('n') ? rect.y : rect.y+rect.height;
}

function unlockedResize(rect, candidate, axis, handle, bounds, min) {
  const output = {...rect}, value = candidate.target.value;
  if (axis === 'x') {
    if (handle.includes('w')) { output.x = Math.max(0,Math.min(rect.x+rect.width-min,value)); output.width = rect.x+rect.width-output.x; }
    else output.width = Math.max(min,Math.min(bounds.width-rect.x,value-rect.x));
  } else if (handle.includes('n')) { output.y = Math.max(0,Math.min(rect.y+rect.height-min,value)); output.height = rect.y+rect.height-output.y; }
  else output.height = Math.max(min,Math.min(bounds.height-rect.y,value-rect.y));
  return output;
}

function proportionalResize(original, candidate, axis, handle, bounds, min) {
  const horizontal = /[ew]/.test(handle), vertical = /[ns]/.test(handle), target = candidate.target.value;
  const dimension = axis === 'x' ? (handle.includes('w') ? original.x+original.width-target : target-original.x) : handle.includes('n') ? original.y+original.height-target : target-original.y;
  const factor = dimension / (axis === 'x' ? original.width : original.height);
  if (!(factor > 0) || original.width*factor < min || original.height*factor < min) return null;
  const width = original.width*factor, height = original.height*factor;
  const rect = { ...original, x: horizontal ? handle.includes('w') ? original.x+original.width-width : original.x : original.x+(original.width-width)/2,
    y: vertical ? handle.includes('n') ? original.y+original.height-height : original.y : original.y+(original.height-height)/2, width,height };
  return inside(rect,bounds) ? rect : null;
}

/**
 * `rect` is the proposed geometry after the normal bounds/lock-aware drawing,
 * resize or move calculation. For a resize, pass the gesture's original rect
 * and handle so aspect lock preserves its original ratio and opposite anchor.
 * References must be on the same screenshot; exclude the entire moving selection.
 */
export function snapRectangle(rect, references, bounds, { mode='move', handle='se', original=rect, tolerance=6, minSize=1, excludeIds=[] }={}) {
  const unchanged = value => ({rect:{...value},guides:[],dx:value.x-rect.x,dy:value.y-rect.y});
  if (!validBounds(bounds) || !inside(rect,bounds) || !inside(original,bounds) || !Number.isFinite(tolerance) || tolerance < 0 || !['move','resize','draw'].includes(mode)) return unchanged(rect);
  if (mode !== 'move' && original.boxConstraints?.sizeLocked) return unchanged({...rect,...geometry(original)});
  const excluded = new Set(excludeIds), xTargets=targets(references,bounds,'x',excluded,rect), yTargets=targets(references,bounds,'y',excluded,rect);
  const x=candidates(rect,xTargets,'x',mode,handle,tolerance), y=candidates(rect,yTargets,'y',mode,handle,tolerance);
  let output={...rect}; const guides=[];
  const guide = (axis,target) => ({axis,value:target.value,from:0,to:axis === 'x' ? bounds.height : bounds.width,label:target.label});
  if (mode === 'move') {
    for (const [axis,list] of [['x',x],['y',y]]) {
      const match = list.find(candidate => inside({...output,[axis]:output[axis]+candidate.delta},bounds));
      if (match) { output[axis]+=match.delta; guides.push(guide(axis,match.target)); }
    }
  } else if (original.boxConstraints?.aspectLocked) {
    const options = [...x.map(candidate=>({axis:'x',candidate})),...y.map(candidate=>({axis:'y',candidate}))].sort((a,b)=>Math.abs(a.candidate.delta)-Math.abs(b.candidate.delta));
    for (const option of options) {
      const next=proportionalResize(original,option.candidate,option.axis,handle,bounds,minSize);
      if (!next || Math.abs(edge(next,option.axis,handle)-option.candidate.target.value)>EPSILON) continue;
      output={...rect,...geometry(next)};
      for (const [axis,list] of [['x',xTargets],['y',yTargets]]) {
        if ((axis==='x'&&!/[ew]/.test(handle)) || (axis==='y'&&!/[ns]/.test(handle))) continue;
        const match=list.find(target=>Math.abs(edge(output,axis,handle)-target.value)<=EPSILON);
        if(match)guides.push(guide(axis,match));
      }
      break;
    }
  } else {
    for (const [axis,list] of [['x',x],['y',y]]) {
      for (const match of list) {
        const next=unlockedResize(output,match,axis,handle,bounds,minSize);
        if (!inside(next,bounds) || Math.abs(edge(next,axis,handle)-match.target.value)>EPSILON) continue;
        output=next;guides.push(guide(axis,match.target));break;
      }
    }
  }
  return {rect:output,guides,dx:output.x-rect.x,dy:output.y-rect.y};
}
