import {icon} from './ui.js';

const tools = { v:'select', b:'rectangle', m:'move', r:'remove', d:'measure', c:'crop' };
const directions = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] };

// View preferences are independent of annotation data and undo history.
export function createWorkspaceControls({busy, setTool, nudge, changeShot, group, duplicate, dropped, focusCard}) {
  const get = id => document.getElementById(id);
  const app=get('editorApp'), panel=get('notesPanel'), stage=get('canvasStage');
  const grip=get('panelGrip'), toggle=get('togglePanel'), peek=get('peekButton');
  const compact=get('compactCards'), current=get('currentOnly'), shortcuts=get('shortcuts');
  const narrow=matchMedia('(max-width: 899px)');
  let pan=null, space=false, resizing=null, preview=false;
  const preference = key => {
    try { return localStorage.getItem('annotator:editor:'+key); } catch { return null; }
  };
  const remember = (key,value) => {
    try { localStorage.setItem('annotator:editor:'+key,String(value)); } catch { /* Session-only view. */ }
  };

  function showPanel(show=true) {
    app.classList.toggle('panel-hidden',!show);
    toggle.setAttribute('aria-expanded',String(show));
    panel.inert=!show;
    if (!show && panel.contains(document.activeElement)) stage.focus({preventScroll:true});
  }
  function togglePanel(){ showPanel(app.classList.contains('panel-hidden')); }
  toggle.onclick=togglePanel;
  get('panelClose').onclick=()=>showPanel(false);
  narrow.addEventListener('change',()=>showPanel(!narrow.matches));
  showPanel(!narrow.matches);

  const minWidth=320;
  function width(requested) {
    const max=Math.max(minWidth,Math.min(innerWidth-570,620));
    const px=Math.round(Math.max(minWidth,Math.min(max,requested)));
    if(requested>0) app.style.setProperty('--manual-panel',px+'px');
    else app.style.removeProperty('--manual-panel');
    grip.setAttribute('aria-valuemin',minWidth);
    grip.setAttribute('aria-valuemax',max);
    grip.setAttribute('aria-valuenow',requested>0?px:panel.offsetWidth);
    return px;
  }
  function restoreWidth(){width(Number(preference('width')));}
  restoreWidth();
  window.addEventListener('resize',restoreWidth);
  grip.onpointerdown=event=>{
    if(event.button!==0||busy())return;
    event.preventDefault();
    resizing={pointerId:event.pointerId,x:event.clientX,width:panel.offsetWidth};
    grip.setPointerCapture(event.pointerId);
    app.classList.add('resizing');
  };
  grip.onpointermove=event=>{
    if(resizing?.pointerId===event.pointerId)width(resizing.width+resizing.x-event.clientX);
  };
  grip.onpointerup=event=>{
    if(resizing?.pointerId!==event.pointerId)return;
    remember('width',width(resizing.width+resizing.x-event.clientX));
    resizing=null; app.classList.remove('resizing');
  };
  grip.onlostpointercapture=()=>{
    if(resizing){resizing=null;app.classList.remove('resizing');restoreWidth();}
  };
  grip.ondblclick=()=>{remember('width',0);restoreWidth();};
  grip.onkeydown=event=>{
    if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(event.key))return;
    event.preventDefault();event.stopPropagation();
    if(event.key==='Enter')return grip.ondblclick();
    const next=event.key==='Home'?minWidth:event.key==='End'?620:panel.offsetWidth+(event.key==='ArrowLeft'?16:-16);
    remember('width',width(next));
  };

  function setCompact(on) {
    panel.classList.toggle('compact-notes',on);
    compact.setAttribute('aria-pressed',String(on));
    compact.title=on?'Expand notes':'Compact notes';
    compact.replaceChildren(icon(on?'expand':'compact'));
  }
  setCompact(preference('compact')==='true');
  compact.onclick=()=>{
    const on=!panel.classList.contains('compact-notes');
    setCompact(on);remember('compact',on);
  };

  const fit=()=>{
    if (busy() || get('viewMode').disabled) return;
    get('viewMode').value='fit';
    get('viewMode').dispatchEvent(new Event('change'));
  };
  get('fitButton').onclick=fit;
  function previewMarks(hide) {
    if(preview===hide)return;
    preview=hide;
    stage.classList.toggle('preview',hide);
    peek.setAttribute('aria-pressed',String(hide));
    peek.title=hide?'Show marks (H)':'Hide marks (H) · Blur stays on';
  }
  peek.onclick=()=>previewMarks(!preview);
  const help=()=>{if(!busy())shortcuts.showModal();};
  get('keyHelp').onclick=help;
  get('startBox').onclick=()=>{setTool('rectangle'); if(narrow.matches) showPanel(false); stage.focus();};
  get('showAll').onclick=()=>current.click();

  function endPan() {
    if(pan && stage.hasPointerCapture(pan.id))stage.releasePointerCapture(pan.id);
    pan=null;
    stage.classList.remove('panning');
  }
  function releaseSpace(){space=false;stage.classList.remove('pan-ready');endPan();}
  stage.addEventListener('pointerdown',event=>{
    if (pan || busy()) return;
    if ((space&&event.button===0)||event.button===1){
      event.preventDefault(); event.stopPropagation();
      stage.setPointerCapture(event.pointerId);
      pan={id:event.pointerId,x:event.clientX+stage.scrollLeft,y:event.clientY+stage.scrollTop};
      stage.classList.add('panning');
      return;
    }
    if (event.button===0) {
      previewMarks(false);
      if (narrow.matches) showPanel(false);
      stage.focus({preventScroll:true});
    }
  },true);
  stage.addEventListener('pointermove',event=>{
    if (pan?.id!==event.pointerId)return;
    event.preventDefault();
    stage.scrollTo(pan.x-event.clientX,pan.y-event.clientY);
  });
  for (const name of ['pointerup','pointercancel','lostpointercapture']) {
    stage.addEventListener(name,event=>{if (pan?.id===event.pointerId)endPan();});
  }
  stage.addEventListener('dblclick',event=>{if(!busy()&&!space&&event.button===0)focusCard(event);});
  window.addEventListener('blur',releaseSpace);
  document.addEventListener('keyup',event=>{if(event.code==='Space')releaseSpace();});
  const editing=event=>event.target.closest?.('input,textarea,select,[contenteditable="true"]');
  document.addEventListener('keydown',event=>{
    if (event.defaultPrevented || event.isComposing || editing(event) || event.altKey ||
        document.querySelector('dialog[open]') || !get('screenshotPasteMenu').hidden || busy()) return;
    const key=event.key.toLowerCase();
    if(event.ctrlKey||event.metaKey){
      if(key==='g'){event.preventDefault();group();}
      if(key==='d' && !event.shiftKey){event.preventDefault();if(!event.repeat)duplicate();}
      return;
    }
    if(event.code==='Space' && !event.target.closest?.('button,summary')){
      event.preventDefault();space=true;stage.classList.add('pan-ready');return;
    }
    if(pan||resizing)return;
    if(event.key==='Escape'&&preview){event.preventDefault();previewMarks(false);return;}
    if(event.key==='Escape'&&narrow.matches&&!panel.inert){event.preventDefault();showPanel(false);return;}
    if(directions[event.key]&&!event.target.closest?.('[role="tab"],summary,[role="separator"]')){
      if(nudge(...directions[event.key],event.shiftKey?10:1,event.repeat))event.preventDefault();
      return;
    }
    if(event.repeat||event.shiftKey&&event.key!=='?')return;
    if (Object.hasOwn(tools,key)) setTool(tools[key]);
    else if (event.key==='?') help();
    else if (key==='h') peek.click();
    else if (key==='f') fit();
    else if (key==='['||key===']') changeShot(key==='['?-1:1);
    else if (key==='\\') togglePanel();
    else return;
    event.preventDefault();
  });
  // Only file drops are handled here. Internal card and screenshot drags
  // have distinct data-transfer types and keep their normal drop targets.
  const files=event=>event.dataTransfer?.types.includes('Files');
  document.addEventListener('dragover',event=>{
    if(!files(event))return;
    event.preventDefault();
    const accepting=!busy()&&!document.querySelector('dialog[open]');
    event.dataTransfer.dropEffect=accepting?'copy':'none';
    app.classList.toggle('drop-files',accepting);
  });
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget)app.classList.remove('drop-files');});
  document.addEventListener('drop',event=>{
    app.classList.remove('drop-files');
    if(!files(event))return;
    event.preventDefault();
    if(!busy()&&!document.querySelector('dialog[open]'))dropped([...event.dataTransfer.files]);
  });

  return { showPanel, previewMarks, get narrow(){return narrow.matches;} };
}
