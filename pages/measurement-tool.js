import { measureBoxRatio, drawMeasurementBox, resizeBox, setBoxDimension } from '../src/box-geometry.js';

// Personal transient state. Nothing here enters annotation shapes, their history,
// IndexedDB, screenshot exports or generated implementation instructions.
export function createMeasurementTool({ canvas, stage, panel, getId, onChange, onCopy, onExit }) {
  const states = new Map(); let drag = null;
  const preset = panel.querySelector('#measurePreset'), output = panel.querySelector('#measureRatio'), details = panel.querySelector('#measureDetails');
  const widthInput = panel.querySelector('#measureWidth'), heightInput = panel.querySelector('#measureHeight');
  const copy = panel.querySelector('#measureCopy'), clearButton = panel.querySelector('#measureClear');
  const kind=panel.querySelector('#measureKind');
  const bounds = () => ({ width: canvas.width, height: canvas.height });
  const state = () => {
    if (!getId()) return null;
    let entry = states.get(getId());
    if (!entry || entry.width !== canvas.width || entry.height !== canvas.height) {
      entry = { ...bounds(), rect: null, gap:null,kind:'box',preset: 'free', history: [{ rect: null,gap:null,kind:'box', preset: 'free' }], index: 0 }; states.set(getId(), entry);
    }
    return entry;
  };
  const selectedRatio = entry => entry.preset === 'free' ? null : entry.preset.split(':').map(Number);
  const displayedRect = () => state()?.kind==='gap'?null:drag ? drag.preview : state()?.rect;
  const displayedGap = () => state()?.kind!=='gap'?null:drag?.mode.startsWith('gap')?drag.preview:state()?.pendingPoint?{a:state().pendingPoint,b:state().hoverPoint||state().pendingPoint}:state()?.gap;
  const clampPoint = point=>({x:Math.max(0,Math.min(canvas.width,point.x)),y:Math.max(0,Math.min(canvas.height,point.y))});
  const gapText=gap=>{const x=Math.abs(gap.a.x-gap.b.x),y=Math.abs(gap.a.y-gap.b.y);return{label:`Gap ${Math.round(x*10)/10} × ${Math.round(y*10)/10} px`,detail:`Distance ${Math.round(Math.hypot(x,y)*10)/10} px · Horizontal ${Math.round(x/canvas.width*1000)/10}% · Vertical ${Math.round(y/canvas.height*1000)/10}%`};};
  function render() {
    const entry = state(), rect = displayedRect(), ratio = rect && measureBoxRatio(rect);
    const gap=displayedGap(),spacing=entry?.kind==='gap';kind.value=entry?.kind||'box';kind.disabled=!entry||!!drag;
    preset.closest('label').hidden=spacing;panel.querySelector('.measurement-dimensions').hidden=spacing;
    preset.disabled = !entry || !!drag; preset.value = entry?.preset || 'free';
    output.textContent = ratio ? `Ratio ${ratio.label}` : 'Draw a box to measure';
    details.textContent = ratio ? `${ratio.dimensions} · Measured ${ratio.exact} (${ratio.decimal})` : '';
    if(spacing){output.textContent=gap?gapText(gap).label:'Click or drag between two edges';details.textContent=gap?gapText(gap).detail:'';}
    panel.querySelector('#measureHelp').textContent=spacing?'Click two edges or drag between them. Drag an endpoint to adjust. Values use screenshot pixels.':'Draw a box, then drag its handles or edit the dimensions. Presets keep their ratio; Free lets you change proportions.';
    for (const [input, key] of [[widthInput, 'width'], [heightInput, 'height']]) {
      input.disabled = !rect || !!drag;
      if (document.activeElement !== input) input.value = rect ? String(Math.round(rect[key] * 1000) / 1000) : '';
    }
    copy.disabled = clearButton.disabled = !(rect||gap) || !!drag;
  }
  function changed() { render(); onChange(); }
  function commit(rect, ratioPreset = state()?.preset || 'free',gap=state()?.gap||null,measurementKind=state()?.kind||'box') {
    const entry = state(); if (!entry) return;
    if (JSON.stringify(rect) === JSON.stringify(entry.rect) && entry.preset === ratioPreset&&JSON.stringify(gap)===JSON.stringify(entry.gap)&&entry.kind===measurementKind) { changed(); return; }
    entry.rect = rect ? { ...rect } : null; entry.preset = ratioPreset;entry.gap=structuredClone(gap);entry.kind=measurementKind;entry.pendingPoint=null;
    entry.history = entry.history.slice(0, entry.index + 1); entry.history.push({ rect: entry.rect ? { ...entry.rect } : null,gap:structuredClone(gap),kind:measurementKind, preset: ratioPreset }); entry.index++;
    changed();
  }
  function hit(point) {
    const rect = state()?.rect; if (!rect) return null;
    const tolerance = 12 * canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
    const right = rect.x + rect.width, bottom = rect.y + rect.height;
    const handles = [['nw',rect.x,rect.y,'nwse-resize'],['ne',right,rect.y,'nesw-resize'],['sw',rect.x,bottom,'nesw-resize'],['se',right,bottom,'nwse-resize'],
      ['w',rect.x,rect.y+rect.height/2,'ew-resize'],['e',right,rect.y+rect.height/2,'ew-resize'],['n',rect.x+rect.width/2,rect.y,'ns-resize'],['s',rect.x+rect.width/2,bottom,'ns-resize']];
    const found = handles.map(([name,x,y,cursor]) => ({name,cursor,distance:Math.hypot(point.x-x,point.y-y)})).filter(handle => handle.distance <= tolerance).sort((a,b)=>a.distance-b.distance)[0];
    if (found) return { mode: 'resize', ...found };
    return point.x >= rect.x && point.x <= right && point.y >= rect.y && point.y <= bottom ? { mode: 'move', cursor: 'grab' } : null;
  }
  function pointerDown(point, forceDraw = false) {
    const entry = state(); if (!entry) return;
    if(entry.kind==='gap'){
      point=clampPoint(point);const tolerance=12*canvas.width/Math.max(1,canvas.getBoundingClientRect().width);
      const endpoint=entry.gap&&!forceDraw?['a','b'].find(key=>Math.hypot(point.x-entry.gap[key].x,point.y-entry.gap[key].y)<=tolerance):null;
      drag={mode:endpoint?'gap-end':'gap-new',endpoint,second:!!entry.pendingPoint,start:entry.pendingPoint||point,preview:endpoint?structuredClone(entry.gap):{a:entry.pendingPoint||point,b:point}};changed();return;
    }
    const target = forceDraw ? null : hit(point);
    drag = { mode: target?.mode || 'draw', handle: target?.name, start: point, original: entry.rect ? { ...entry.rect } : null, preview: target ? { ...entry.rect } : null };
    changed();
  }
  function pointerMove(point) {
    if (!drag) return;
    if(drag.mode.startsWith('gap')){point=clampPoint(point);if(drag.mode==='gap-end')drag.preview[drag.endpoint]=point;else drag.preview={a:drag.start,b:point};changed();return;}
    const entry = state(), ratio = selectedRatio(entry), dx = point.x - drag.start.x, dy = point.y - drag.start.y;
    if (drag.mode === 'draw') drag.preview = drawMeasurementBox(drag.start, point, bounds(), ratio);
    else if (drag.mode === 'resize') drag.preview = resizeBox({ ...drag.original, boxConstraints: { aspectLocked: !!ratio } }, drag.handle, dx, dy, bounds(), 1);
    else drag.preview = { ...drag.original,
      x: drag.original.x + Math.max(-drag.original.x, Math.min(dx, canvas.width - drag.original.x - drag.original.width)),
      y: drag.original.y + Math.max(-drag.original.y, Math.min(dy, canvas.height - drag.original.y - drag.original.height)) };
    changed();
  }
  function pointerUp(point) {
    if(drag?.mode.startsWith('gap')){
      pointerMove(point);const entry=state(),gap=drag.preview,second=drag.second;drag=null;
      if(Math.hypot(gap.a.x-gap.b.x,gap.a.y-gap.b.y)>=1)commit(entry.rect,entry.preset,gap,'gap');
      else{entry.pendingPoint=second?null:clampPoint(point);entry.hoverPoint=null;changed();}return;
    }
    if (!drag) return; pointerMove(point); const rect = drag.preview; drag = null;
    if (rect?.width >= 1 && rect?.height >= 1) commit(rect); else changed();
  }
  function cancel() { drag = null;const entry=state();if(entry)entry.pendingPoint=null;changed(); }
  function history(delta) {
    if (drag) { cancel(); return; }
    const entry = state(); if (!entry) return;
    entry.index = Math.max(0, Math.min(entry.history.length - 1, entry.index + delta));
    const snapshot = entry.history[entry.index]; entry.rect = snapshot.rect ? { ...snapshot.rect } : null; entry.preset = snapshot.preset;entry.gap=structuredClone(snapshot.gap);entry.kind=snapshot.kind;entry.pendingPoint=null; changed();
  }
  function clear() { drag = null;const entry=state();if(entry)entry.pendingPoint=null;commit(entry?.kind==='gap'?entry.rect:null,entry?.preset,entry?.kind==='gap'?null:entry?.gap); }
  kind.addEventListener('change',()=>{const entry=state();if(!entry||drag)return;commit(entry.rect,entry.preset,entry.gap,kind.value);});
  preset.addEventListener('change', () => {
    const entry = state(); if (!entry || drag) return;
    const value = preset.value;
    if (value === 'free') { commit(entry.rect, value); return; }
    const ratio = value.split(':').map(Number); let rect = entry.rect;
    if (rect) rect = drawMeasurementBox(rect, { x: rect.x + rect.width, y: rect.y + rect.width * ratio[1] / ratio[0] }, bounds(), ratio);
    else {
      const image = canvas.getBoundingClientRect(), view = stage.getBoundingClientRect(), scale = image.width / canvas.width;
      const left = Math.max(0, (view.left - image.left) / scale), top = Math.max(0, (view.top - image.top) / scale);
      const visibleWidth = Math.min(canvas.width, (view.right - image.left) / scale) - left;
      const visibleHeight = Math.min(canvas.height, (view.bottom - image.top) / scale) - top;
      const width = Math.min(visibleWidth * .6, visibleHeight * .6 * ratio[0] / ratio[1]), height = width * ratio[1] / ratio[0];
      rect = { x: left + (visibleWidth-width)/2, y: top + (visibleHeight-height)/2, width, height };
    }
    commit(rect, value);
  });
  for (const [input, key] of [[widthInput,'width'],[heightInput,'height']]) {
    input.addEventListener('change', () => {
      const entry = state(), value = Number(input.value);
      if (!entry?.rect || drag || !(value >= 1)) { input.value = entry?.rect ? String(Math.round(entry.rect[key] * 1000) / 1000) : ''; render(); return; }
      const next = setBoxDimension({ ...entry.rect, boxConstraints: { aspectLocked: !!selectedRatio(entry) } }, key, value, bounds());
      commit(next); input.value = String(Math.round(next[key] * 1000) / 1000);
    });
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); input.blur(); } });
  }
  copy.addEventListener('click', async () => {
    const gap=displayedGap();if(gap){try{const text=gapText(gap);await navigator.clipboard.writeText(`${text.label} — ${text.detail}`);onCopy('Gap measurement copied.');}catch{onCopy('Could not copy the gap measurement.');}return;}
    const ratio = displayedRect() && measureBoxRatio(displayedRect()); if (!ratio) return;
    try { await navigator.clipboard.writeText(`${ratio.copy} — ${ratio.dimensions}`); onCopy('Measurement copied.'); } catch { onCopy('Could not copy. Select the measurement text and copy it.'); }
  });
  clearButton.addEventListener('click', clear); panel.querySelector('#measureBack').addEventListener('click', onExit);
  return { render, pointerDown, pointerMove, pointerUp, cancel, clear, undo: () => history(-1), redo: () => history(1),
    hover:point=>{const entry=state();if(entry?.kind==='gap'&&entry.pendingPoint&&!drag){entry.hoverPoint=clampPoint(point);changed();}},
    cursor: point => state()?.kind==='gap'?'crosshair':hit(point)?.cursor || 'crosshair', get rect() { return displayedRect(); },get gap(){return displayedGap();},
    get canUndo() { return !!drag || (state()?.index || 0) > 0; }, get canRedo() { const entry=state(); return !drag && entry?.index < entry?.history.length-1; } };
}
