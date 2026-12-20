import { getDesignSession,saveDesignSession,appendProposedCapture,canvasBlob,downloadDesignBlob } from '../src/design-sessions.js';
import { renderProposed,renderLabeledProposal,renderMockupPair } from '../src/mockup-render.js';
import { resizeBox } from '../src/box-geometry.js';

const id=new URL(location.href).searchParams.get('session'),canvas=document.querySelector('#mockupCanvas'),ctx=canvas.getContext('2d'),status=document.querySelector('#status');
let session,base,state,history=[],index=0,mode='select',selection=null,drag=null,busy=true,writeChain=Promise.resolve(),revision=0;
const byId=id=>document.querySelector('#'+id),clone=value=>structuredClone(value),selected=()=>state?.pieces.find(piece=>piece.id===state.selectedId);
function message(text){status.textContent=text;}
function persist(){if(!session)return;const own=++revision;session.state=clone(state);session.history=clone(history);session.historyIndex=index;session.mode=mode;message('Saving…');writeChain=saveDesignSession(session).then(()=>{if(own===revision)message('Mockup saved locally');}).catch(()=>message('Save failed. Click a tool action to retry; keep this tab open.'));}
function commit(){history=history.slice(0,index+1);history.push(clone(state));if(history.length>50)history.shift();index=history.length-1;persist();render();}
function point(event){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(canvas.width,(event.clientX-r.left)/r.width*canvas.width)),y:Math.max(0,Math.min(canvas.height,(event.clientY-r.top)/r.height*canvas.height))};}
function handles(piece){const right=piece.x+piece.width,bottom=piece.y+piece.height;return[['nw',piece.x,piece.y],['ne',right,piece.y],['sw',piece.x,bottom],['se',right,bottom],['w',piece.x,piece.y+piece.height/2],['e',right,piece.y+piece.height/2],['n',piece.x+piece.width/2,piece.y],['s',piece.x+piece.width/2,bottom]];}
let paintFrame = 0;
function paint() {
  paintFrame = 0;
  if (!base) return;
  const scale = canvas.width / Math.max(1,canvas.getBoundingClientRect().width);
  if (mode === 'select') {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(base,0,0);
  } else renderProposed(base,state,canvas);
  const piece=selected();
  if (selection) {
    ctx.save();
    ctx.strokeStyle='#ff714e';
    ctx.lineWidth=2*scale;
    ctx.setLineDash([7*scale,4*scale]);
    ctx.strokeRect(selection.x,selection.y,selection.width,selection.height);
    ctx.restore();
  }
  if (piece && !piece.hidden && mode==='arrange') {
    ctx.save();
    ctx.strokeStyle='#ff714e';
    ctx.lineWidth=2*scale;
    ctx.strokeRect(piece.x,piece.y,piece.width,piece.height);
    ctx.fillStyle='#ffffff';
    for (const [,x,y] of handles(piece)) {
      ctx.fillRect(x-4*scale,y-4*scale,8*scale,8*scale);
      ctx.strokeRect(x-4*scale,y-4*scale,8*scale,8*scale);
    }
    ctx.restore();
  }
}
function render(){
  if(!base)return;
  if (paintFrame) cancelAnimationFrame(paintFrame);
  paint();
  const piece=selected();
  byId('mockupViewBadge').textContent=mode==='select'?'ORIGINAL SOURCE':'PROPOSED LAYOUT';
  byId('mockupViewBadge').dataset.view=mode==='select'?'source':'proposed';
  canvas.setAttribute('aria-label',mode==='select'?'Original source selection canvas':'Proposed layout arrangement canvas');
  byId('mockupHelp').textContent=mode==='select'?'Drag over the area to lift.':'Drag pieces or nudge with the arrow keys.';
  byId('lift').disabled=busy||!!drag||!selection||selection.width<1||selection.height<1;
  byId('duplicate').disabled=byId('hidePiece').disabled=busy||!!drag||!piece;byId('hidePiece').textContent=piece?.hidden?'Show piece':'Hide piece';
  byId('undo').disabled=busy||!!drag||index<=0;byId('redo').disabled=busy||!!drag||index>=history.length-1;
  byId('selectMode').disabled=byId('arrangeMode').disabled=busy||!!drag;
  for(const field of ['fillColor','lockRatio','reset','exportPair','addProposed'])byId(field).disabled=busy||!!drag;
  byId('fillColor').value=state.fill;byId('lockRatio').checked=state.lockRatio!==false;
  byId('selectMode').classList.toggle('active',mode==='select');byId('arrangeMode').classList.toggle('active',mode==='arrange');canvas.style.cursor=mode==='select'?'crosshair':'grab';
  byId('pieceList').replaceChildren(...state.pieces.map((part,i)=>{const button=document.createElement('button');button.className='piece'+(part.id===state.selectedId?' selected':'');button.type='button';button.disabled=busy||!!drag;button.textContent=`Piece ${i+1}${part.hidden?' · hidden':''} · ${Math.round(part.width)} × ${Math.round(part.height)}`;button.addEventListener('click',()=>{if(busy||drag)return;state.selectedId=part.id;mode='arrange';selection=null;render();});return button;}));
}
canvas.addEventListener('pointerdown',event=>{
  if(!base||busy||drag||event.button!==0)return;event.preventDefault();canvas.setPointerCapture(event.pointerId);const p=point(event);
  if(mode==='select'){drag={mode:'select',pointerId:event.pointerId,start:p};selection={x:p.x,y:p.y,width:0,height:0};}
  else{
    const piece=selected(),tolerance=11*canvas.width/Math.max(1,canvas.getBoundingClientRect().width);
    const handle=piece&&!piece.hidden?handles(piece).find(([,x,y])=>Math.hypot(x-p.x,y-p.y)<=tolerance):null;
    const hit=handle?piece:[...state.pieces].reverse().find(piece=>!piece.hidden&&p.x>=piece.x&&p.x<=piece.x+piece.width&&p.y>=piece.y&&p.y<=piece.y+piece.height);
    if(!hit){state.selectedId=null;render();return;}state.selectedId=hit.id;drag={mode:handle?'resize':'move',pointerId:event.pointerId,start:p,original:clone(hit),handle:handle?.[0]};
  }render();
});
function move(event){
  if(!drag||drag.pointerId!==event.pointerId)return;const p=point(event),dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(drag.mode==='select')selection={x:Math.min(p.x,drag.start.x),y:Math.min(p.y,drag.start.y),width:Math.abs(dx),height:Math.abs(dy)};
  else{const piece=state.pieces.find(piece=>piece.id===drag.original.id);if(drag.mode==='move'){piece.x=drag.original.x+Math.max(-drag.original.x,Math.min(dx,canvas.width-drag.original.x-drag.original.width));piece.y=drag.original.y+Math.max(-drag.original.y,Math.min(dy,canvas.height-drag.original.y-drag.original.height));}
    else Object.assign(piece,resizeBox({...drag.original,boxConstraints:{aspectLocked:byId('lockRatio').checked}},drag.handle,dx,dy,{width:canvas.width,height:canvas.height},1));}
  // Dragging changes the canvas only. Rebuild controls once at release.
  if (!paintFrame) paintFrame=requestAnimationFrame(paint);
}
canvas.addEventListener('pointermove',move);
canvas.addEventListener('pointerup',event=>{if(!drag||drag.pointerId!==event.pointerId)return;move(event);const changed=drag.mode!=='select'&&JSON.stringify(selected())!==JSON.stringify(drag.original);drag=null;if(changed)commit();else render();});
canvas.addEventListener('pointercancel',()=>{if(drag?.original){const at=state.pieces.findIndex(piece=>piece.id===drag.original.id);state.pieces[at]=drag.original;}drag=null;selection=null;render();});
document.addEventListener('keydown',event=>{
  if (busy || drag || event.defaultPrevented || event.target.closest('input,textarea,select')) return;
  if ((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='z') {
    event.preventDefault();
    byId(event.shiftKey?'redo':'undo').click();
    return;
  }
  if (event.key==='Escape') { selection=null; state.selectedId=null; render(); return; }
  const piece=selected();
  if (mode!=='arrange' || !piece || piece.hidden || event.ctrlKey || event.altKey || event.metaKey) return;
  const delta = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
  if (!Array.isArray(delta)) return;
  event.preventDefault();
  const step=event.shiftKey?10:1;
  const x=Math.max(0,Math.min(canvas.width-piece.width,piece.x+delta[0]*step));
  const y=Math.max(0,Math.min(canvas.height-piece.height,piece.y+delta[1]*step));
  if(x!==piece.x||y!==piece.y){Object.assign(piece,{x,y});commit();}
});
byId('selectMode').addEventListener('click',()=>{if(!busy&&!drag){mode='select';selection=null;persist();render();}});byId('arrangeMode').addEventListener('click',()=>{if(!busy&&!drag){mode='arrange';selection=null;persist();render();}});
byId('lift').addEventListener('click',()=>{if(busy||drag||!selection||selection.width<1||selection.height<1)return;const rect=clone(selection),piece={id:crypto.randomUUID(),source:rect,...rect,hidden:false};state.masks.push({...rect,fill:state.fill});state.pieces.push(piece);state.selectedId=piece.id;selection=null;mode='arrange';commit();});
byId('duplicate').addEventListener('click',()=>{const original=selected();if(busy||drag||!original)return;const piece={...clone(original),id:crypto.randomUUID(),x:Math.min(canvas.width-original.width,original.x+20),y:Math.min(canvas.height-original.height,original.y+20),hidden:false};state.pieces.push(piece);state.selectedId=piece.id;mode='arrange';selection=null;commit();});
byId('hidePiece').addEventListener('click',()=>{const piece=selected();if(busy||drag||!piece)return;piece.hidden=!piece.hidden;mode='arrange';selection=null;commit();});
byId('fillColor').addEventListener('change',event=>{if(busy||drag)return;state.fill=event.target.value;for(const mask of state.masks)mask.fill=state.fill;mode='arrange';selection=null;commit();});
byId('lockRatio').addEventListener('change',event=>{if(busy||drag)return;state.lockRatio=event.target.checked;persist();});
byId('undo').addEventListener('click',()=>{if(busy||drag||index<=0)return;state=clone(history[--index]);selection=null;mode='arrange';persist();render();});
byId('redo').addEventListener('click',()=>{if(busy||drag||index>=history.length-1)return;state=clone(history[++index]);selection=null;mode='arrange';persist();render();});
byId('reset').addEventListener('click',()=>{if(busy||drag)return;state={pieces:[],masks:[],selectedId:null,fill:state.fill};selection=null;mode='select';commit();});
async function exportAction(operation){if(!base||busy||drag)return;busy=true;byId('exportPair').disabled=byId('addProposed').disabled=true;render();try{await writeChain;await operation();}catch(error){message(error.message||'Could not export this mockup.');}finally{busy=false;byId('exportPair').disabled=byId('addProposed').disabled=false;render();}}
byId('exportPair').addEventListener('click',()=>exportAction(async()=>{await downloadDesignBlob(await canvasBlob(renderMockupPair(base,state,{originalRole:session.screenshot.imageRole==='proposed'||session.screenshot.derivedType==='manual-mockup'?'proposed':'captured'})),`Annotator Desk/mockup-original-proposed-${Date.now()}.png`);message('Original / Proposed pair exported.');}));
byId('addProposed').addEventListener('click',()=>exportAction(async()=>{const result=await appendProposedCapture(session,await canvasBlob(renderLabeledProposal(base,state)));message(result.appended?'Proposed screenshot added.':'Opened a separate Original/Proposed pair to keep its source context intact.');}));
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(sender.id!==chrome.runtime.id||message?.type!=='design-session-probe'||message.kind!=='mockup'||message.sessionId!==id)return false;
  chrome.tabs.getCurrent().then(tab=>sendResponse({sessionId:id,tabId:tab?.id}));return true;
});
async function initialize(){try{session=await getDesignSession(id);if(!session||session.kind!=='mockup')throw new Error('This mockup session is unavailable. Open it from an annotation.');base=await createImageBitmap(session.screenshot.baseBlob||session.screenshot.originalBlob);canvas.width=base.width;canvas.height=base.height;
 state=clone(session.state||{pieces:[],masks:[],selectedId:null,fill:'#ffffff'});history=session.history?.length?clone(session.history):[clone(state)];index=Math.max(0,Math.min(session.historyIndex||0,history.length-1));mode=['select','arrange'].includes(session.mode)?session.mode:state.pieces.length?'arrange':'select';byId('fillColor').value=state.fill;busy=false;message('Mockup saved locally');render();
}catch(error){message(error.message);for(const control of document.querySelectorAll('button,input'))control.disabled=true;}}
await initialize();
