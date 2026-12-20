// Viewing affects CSS only. Annotation and export coordinates stay at image resolution.
export function createCanvasView({ stage, frame, canvas, getId, getDPR, isBusy, onChange, isRendering=()=>false }) {
  const modeSelect = document.querySelector('#viewMode');
  const label = document.querySelector('#zoomValue');
  const zoomIn = document.querySelector('#zoomIn');
  const zoomOut = document.querySelector('#zoomOut');
  const views = new Map();
  let scale = 1, resizing, lastLayout = '';
  const state = () => {
    const id = getId();
    if (!views.has(id)) views.set(id, { mode: 'auto', zoom: 1, x: 0, y: 0 });
    return views.get(id);
  };
  function apply() {
    if(isRendering())return;
    if (!getId() || canvas.hidden) {
      lastLayout = '';
      modeSelect.disabled = zoomIn.disabled = zoomOut.disabled = true;
      return;
    }
    const view = state(), width = canvas.width, height = canvas.height;
    const availableWidth = Math.max(1, stage.clientWidth - 56);
    const availableHeight = Math.max(1, stage.clientHeight - 56);
    const fit = Math.min(1, availableWidth / width, availableHeight / height);
    if (view.mode === 'fit') scale = fit;
    else if (view.mode === 'width') scale = availableWidth / width;
    else if (view.mode === 'actual') scale = 1;
    else if (view.mode === 'zoom') scale = view.zoom;
    else {
      // Tall narrow images need readable text, rather than a tiny whole-image preview.
      const tall = height / width > 1.6 && height > availableHeight;
      scale = tall ? Math.min(availableWidth, Math.max(400, width / Math.max(1, getDPR()))) / width : fit;
    }
    const displayedWidth = width * scale, displayedHeight = height * scale;
    const frameWidth = Math.max(stage.clientWidth, displayedWidth + 56);
    const frameHeight = Math.max(stage.clientHeight, displayedHeight + 56);
    const layout = JSON.stringify([getId(), view.mode, scale, frameWidth, frameHeight, width, height]);
    if (layout === lastLayout) {
      // A tool/selection refresh must not restore an older scroll position while
      // the browser still has a wheel/scroll event queued.
      view.x = stage.scrollLeft; view.y = stage.scrollTop;
      return;
    }
    lastLayout = layout;
    Object.assign(frame.style, { width: `${frameWidth}px`, height: `${frameHeight}px` });
    Object.assign(canvas.style, {
      width: `${displayedWidth}px`, height: `${displayedHeight}px`,
      left: `${Math.max(28, (frameWidth - displayedWidth) / 2)}px`,
      top: `${Math.max(28, (frameHeight - displayedHeight) / 2)}px`
    });
    stage.scrollLeft = view.x; stage.scrollTop = view.y;
    view.x = stage.scrollLeft; view.y = stage.scrollTop;
    modeSelect.value = view.mode;
    label.textContent = `${Math.round(scale * 100)}%`;
    zoomIn.disabled = scale >= 4; zoomOut.disabled = scale <= .1;
    modeSelect.disabled = false;
    canvas.dataset.viewMode = view.mode;
    canvas.dataset.viewScale = String(scale);
  }
  function zoom(factor, point) {
    if (!getId() || isBusy()) return;
    const stageRect = stage.getBoundingClientRect(), rect = canvas.getBoundingClientRect();
    const anchor = point || { x: stageRect.left + stage.clientWidth / 2, y: stageRect.top + stage.clientHeight / 2 };
    const imageX = Math.max(0, Math.min(canvas.width, (anchor.x - rect.left) / scale));
    const imageY = Math.max(0, Math.min(canvas.height, (anchor.y - rect.top) / scale));
    const view = state(); view.mode = 'zoom'; view.zoom = Math.max(.1, Math.min(4, scale * factor));
    apply();
    stage.scrollLeft = parseFloat(canvas.style.left) + imageX * scale - (anchor.x - stageRect.left);
    stage.scrollTop = parseFloat(canvas.style.top) + imageY * scale - (anchor.y - stageRect.top);
    view.x = stage.scrollLeft; view.y = stage.scrollTop;
    onChange();
  }
  modeSelect.addEventListener('change', () => {
    if (isBusy()) { modeSelect.value = state().mode; return; }
    const view = state(); view.mode = modeSelect.value; view.x = view.y = 0;
    apply(); onChange();
  });
  zoomIn.addEventListener('click', () => zoom(1.25));
  zoomOut.addEventListener('click', () => zoom(1 / 1.25));
  stage.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault(); zoom(event.deltaY < 0 ? 1.1 : 1 / 1.1, { x: event.clientX, y: event.clientY });
  }, { passive: false });
  stage.addEventListener('scroll', () => {
    if(isRendering())return;
    if (!getId()) return;
    const view = state(); view.x = stage.scrollLeft; view.y = stage.scrollTop;
  });
  new ResizeObserver(() => {
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(() => { if(isRendering())return;apply(); if (getId()) onChange(); });
  }).observe(stage);
  function focus(rect) {
    if (!getId() || isBusy() || !rect?.width || !rect?.height) return;
    const view = state(); view.mode = 'zoom';
    view.zoom = Math.max(.1, Math.min(4, (stage.clientWidth-80)/rect.width, (stage.clientHeight-80)/rect.height));
    apply();
    stage.scrollLeft = parseFloat(canvas.style.left)+(rect.x+rect.width/2)*scale-stage.clientWidth/2;
    stage.scrollTop = parseFloat(canvas.style.top)+(rect.y+rect.height/2)*scale-stage.clientHeight/2;
    view.x=stage.scrollLeft;view.y=stage.scrollTop;onChange();
  }
  return { apply, focus, snapshot: () => Object.fromEntries([...views].map(([id,value])=>[id,{...value}])),
    restore: saved => { lastLayout = ''; for(const [id,value] of Object.entries(saved||{})) {
      if(['auto','fit','width','actual','zoom'].includes(value?.mode)) views.set(id,{mode:value.mode,zoom:Math.max(.1,Math.min(4,Number(value.zoom)||1)),x:Math.max(0,Number(value.x)||0),y:Math.max(0,Number(value.y)||0)});
    } } };
}
