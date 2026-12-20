import {drawSession} from './scene.js';
import {contextPng, instructionText, copyContextImage, downloadContext} from './lib/context-card.js';
import {connectContextControls} from './lib/context-controls.js';
import {renderAnnotationImage} from './lib/annotation-render.js';
import {buildReviewFile} from './lib/review-file.js';

const $=id=>document.getElementById(id);
const paper=$('paper'), surface=$('surface'), notes=$('notes');
const tools=[...document.querySelectorAll('[data-tool]')];
const labels={box:'Change',move:'Move',remove:'Remove'};
const defaults={box:'',move:'Move the item to the blue box.',remove:'Remove the marked item.'};
const limit=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const tell=message=>{$('hint').textContent=message;};
const past=[],future=[];
let original, previewImage, items=[], selected, gesture, pending, tool='box', busy=false;
let nextId=1, saved='[]', imageVersion=0;

function instructions(){
  if(pending)return 'Mark the new position. Undo cancels this move.';
  if(tool==='move')return 'Box the item, then show where it goes.';
  if(tool==='remove')return 'Box the part you want removed.';
  return 'Drag or tap to mark a change.';
}

function updateButtons(){
  $('save').disabled=busy||!items.length||!!pending;
  $('copyContext').disabled=$('save').disabled;
  $('moreContext').disabled=$('save').disabled;
  for(const b of document.querySelectorAll('#contextMenu [data-mode]')) b.disabled=$('save').disabled;
  $('choose').disabled=busy;
  $('undo').disabled=busy||(!past.length&&!pending);
  $('redo').disabled=busy||!future.length||!!pending;
  $('clear').hidden=!items.length&&!pending;
  $('count').textContent=items.length;
  $('empty').hidden=!!items.length;
  for(const b of tools)b.setAttribute('aria-pressed',b.dataset.tool===tool);
}

function record(){
  past.push(structuredClone(items));
  if(past.length>60)past.shift();
  future.length=0;
}

function restore(direction){
  if(gesture){cancelGesture();return;}
  if(pending){pending=null;selected=null;paint();return;}
  const [from,to]=direction==='undo'?[past,future]:[future,past];
  if(!from.length)return;
  to.push(items);
  items=from.pop();
  selected=null;
  paint();
}

function activeRect(){
  return items.find(item=>item.id===selected?.id)?.regions[selected?.index];
}

function outline(rect=activeRect(),preview=false){
  const edge=$('outline'),grip=$('grip');
  edge.hidden=!rect;
  grip.hidden=!rect||preview||!!pending;
  if(!rect)return;
  const x=n=>100*n/original.width+'%',y=n=>100*n/original.height+'%';
  edge.classList.toggle('destination',rect.moveRole==='destination');
  edge.classList.toggle('preview',preview);
  Object.assign(edge.style,{left:x(rect.x),top:y(rect.y),width:x(rect.width),height:y(rect.height)});
  Object.assign(grip.style,{left:x(rect.x+rect.width),top:y(rect.y+rect.height)});
}

function select(id,index=0){
  selected=id?{id,index}:null;
  for(const card of notes.children)card.classList.toggle('active',card.dataset.id===id);
  outline(pending||activeRect());
}

// Fit the working image once. Drawing pointer feedback does not re-decode
// or repeatedly redraw the full source, even on a tall phone capture.
function fit(){
  if(!original)return;
  const ratio=Math.min((surface.clientWidth-28)/original.width,(surface.clientHeight-28)/original.height);
  const width=Math.max(1,Math.floor(original.width*ratio));
  const height=Math.max(1,Math.floor(original.height*ratio));
  paper.style.width=width+'px';
  paper.style.height=height+'px';
  const w=Math.min(original.width,Math.round(width*1.3));
  const h=Math.min(original.height,Math.round(height*1.3));
  if(previewImage?.width===w&&previewImage.height===h)return;
  previewImage=document.createElement('canvas');
  previewImage.width=w;previewImage.height=h;
  const ctx=previewImage.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(original,0,0,w,h);
  draw();
}
new ResizeObserver(fit).observe(surface);

function button(name,cls){
  const el=document.createElement('button');
  el.type='button';el.className=cls;el.title=name;el.setAttribute('aria-label',name);
  return el;
}

function card(item,i){
  const li=document.createElement('li'),bar=document.createElement('div');
  const text=document.createElement('textarea'),digit=document.createElement('b');
  const number=i+1;
  const jump=button('Find mark '+number,'jump'),del=button('Delete change '+number,'delete');
  li.dataset.id=item.id;bar.className='card-head';digit.textContent=number;
  jump.append(digit,labels[item.type]);del.textContent='×';
  jump.onclick=()=>{
    if(pending){tell(instructions());return;}
    const index=item.type==='move'&&selected?.id===item.id?1-selected.index:0;
    select(item.id,index);paper.focus();
    tell('Use arrow keys to move the mark. Alt + arrows resizes it.');
  };
  del.onclick=()=>{
    record();items=items.filter(row=>row!==item);selected=null;paint();
    (notes.children[Math.min(i,items.length-1)]?.querySelector('.jump')||paper).focus({preventScroll:true});
  };
  text.rows=2;text.maxLength=500;text.spellcheck=false;
  text.autocomplete='off';text.placeholder='What should change?';
  text.setAttribute('aria-label','Note '+number);text.value=item.text;
  let edited=false;
  text.onfocus=()=>{
    edited=false;
    if(!pending&&selected?.id!==item.id)select(item.id);
  };
  text.oninput=()=>{
    if(!edited){record();edited=true;}
    item.text=text.value;updateButtons();
  };
  text.onkeydown=e=>{
    if(e.key==='Escape'||(e.key==='Enter'&&(e.ctrlKey||e.metaKey))){
      e.preventDefault();paper.focus();
    }
  };
  bar.append(jump,del);li.append(bar,text);
  return li;
}

function markedImage(source){
  const sx=source.width/original.width,sy=source.height/original.height;
  const shapes=items.flatMap(item=>item.regions).map(r=>({
    ...r,x:r.x*sx,y:r.y*sy,width:r.width*sx,height:r.height*sy
  }));
  const numbers=new Map(items.map((item,i)=>[item.id,i+1]));
  return renderAnnotationImage(source,shapes,{},numbers);
}

function draw(){
  const display=markedImage(previewImage);
  display.id='image';display.setAttribute('aria-hidden','true');
  const old=$('image');
  old.replaceWith(display);old.width=old.height=1;
}

function paint(focusId){
  draw();
  const top=notes.scrollTop;
  notes.replaceChildren(...items.map(card));
  notes.scrollTop=top;
  select(selected?.id,selected?.index);
  updateButtons();tell(instructions());
  if(focusId){
    const field=notes.querySelector('[data-id="'+focusId+'"] textarea');
    field.focus({preventScroll:true});field.select();
    field.scrollIntoView({block:'nearest'});
  }
}

function setTool(name){
  cancelGesture();pending=null;tool=name;select(null);
  updateButtons();tell(instructions());
}
for(const b of tools)b.onclick=()=>setTool(b.dataset.tool);
$('undo').onclick=()=>restore('undo');
$('redo').onclick=()=>restore('redo');
$('clear').onclick=()=>{
  if(items.length)record();
  items=[];pending=null;selected=null;paint();
};

function sized(x,y,w,h){
  const width=limit(Math.round(w),Math.min(6,original.width),original.width);
  const height=limit(Math.round(h),Math.min(6,original.height),original.height);
  return {x:limit(Math.round(x),0,original.width-width),y:limit(Math.round(y),0,original.height-height),width,height};
}

function tapped(point){
  const w=pending?.width||Math.max(original.width*.19,Math.min(original.width*.27,60*point.scale));
  const h=pending?.height||Math.max(original.height*.07,Math.min(original.height*.16,34*point.scale));
  return sized(point.x-w/2,point.y-h/2,w,h);
}

function add(rect,keyboard=false){
  if(tool==='move'&&!pending){
    select(null);pending={...rect,moveRole:'source'};
    outline(pending);tell(instructions());updateButtons();
    return;
  }
  if(pending&&pending.x===rect.x&&pending.y===rect.y){
    tell('Choose a different destination.');return;
  }
  const id='mark-'+nextId++;
  const regions=pending?[{...pending,groupId:id},{...rect,moveRole:'destination',groupId:id}]:
    [{...rect,groupId:id,action:tool==='remove'?'remove':'box'}];
  pending=null;record();
  items.push({id,type:tool,regions,text:defaults[tool]});
  selected={id,index:regions.length-1};
  paint(keyboard?null:id);
}

function locate(e){
  const r=paper.getBoundingClientRect();
  return {x:limit((e.clientX-r.left)*original.width/r.width,0,original.width),
    y:limit((e.clientY-r.top)*original.height/r.height,0,original.height),scale:original.width/r.width};
}
function hit(p){
  for(let i=items.length-1;i>=0;i--){
    const item=items[i];
    for(let j=item.regions.length-1;j>=0;j--){
      const r=item.regions[j];
      if(p.x>=r.x&&p.x<=r.x+r.width&&p.y>=r.y&&p.y<=r.y+r.height)return {id:item.id,index:j};
    }
  }
}
function cancelGesture(){
  if(gesture&&paper.hasPointerCapture(gesture.pointer))paper.releasePointerCapture(gesture.pointer);
  gesture=null;outline(pending||activeRect());
}
paper.onpointerdown=e=>{
  if(busy||gesture||e.button!==0||!e.isPrimary)return;
  e.preventDefault();paper.focus({preventScroll:true});
  const start=locate(e),resize=e.target===$('grip')&&!!activeRect();
  const match=resize?selected:pending||e.shiftKey?null:hit(start);
  if(!pending)select(match?.id,match?.index);
  gesture={pointer:e.pointerId,start,resize,before:activeRect()};
  paper.setPointerCapture(e.pointerId);
};

function preview(e){
  const end=locate(e),{start,before,resize}=gesture;
  const dx=end.x-start.x,dy=end.y-start.y;
  if(before){
    const shape=resize?sized(before.x,before.y,limit(before.width+dx,1,original.width-before.x),limit(before.height+dy,1,original.height-before.y)):
      sized(before.x+dx,before.y+dy,before.width,before.height);
    return {...before,...shape};
  }
  const point=Math.hypot(dx,dy)<4*start.scale;
  const rect=point?tapped(end):sized(Math.min(start.x,end.x),Math.min(start.y,end.y),Math.abs(dx),Math.abs(dy));
  if(pending)rect.moveRole='destination';
  return rect;
}

paper.onpointermove=e=>{
  if(gesture?.pointer!==e.pointerId)return;
  outline(preview(e),true);
};
paper.onpointerup=e=>{
  if(gesture?.pointer!==e.pointerId)return;
  const rect=preview(e),old=gesture.before;
  gesture=null;
  if(!old){add(rect);return;}
  if(['x','y','width','height'].some(k=>rect[k]!==old[k])){
    record();Object.assign(old,rect);paint();return;
  }
  outline();notes.querySelector('[data-id="'+selected.id+'"] textarea')?.focus();
};
paper.onpointercancel=paper.onlostpointercapture=e=>{
  if(gesture?.pointer===e.pointerId)cancelGesture();
};

document.addEventListener('keydown',e=>{
  if(busy||$('guide').open||e.isComposing)return;
  if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key==='Enter'){
    e.preventDefault();
    if(!e.repeat)void transfer('image');
    return;
  }
  if(e.target.matches('textarea,input'))return;
  const key=e.key.toLowerCase();
  if(e.ctrlKey||e.metaKey){
    if(key==='z'||key==='y'){
      e.preventDefault();restore(e.shiftKey||key==='y'?'redo':'undo');
    }
    return;
  }
  if(key==='escape'){setTool(tool);return;}
  if(gesture)return;
  const shortcut={b:'box',m:'move',r:'remove'}[key];
  if(typeof shortcut==='string'&&!e.altKey){
    e.preventDefault();setTool(shortcut);paper.focus();return;
  }
  if(e.target!==paper)return;
  if(key==='enter'){
    e.preventDefault();
    const x=original.width*(pending && pending.x<original.width/2 ? .73 : .33);
    add(tapped({x,y:original.height/2,scale:original.width/paper.clientWidth}),true);
    return;
  }
  const delta={arrowup:[0,-1],arrowdown:[0,1],arrowleft:[-1,0],arrowright:[1,0]}[key];
  const rect=pending||activeRect();
  if(!Array.isArray(delta)||!rect)return;
  e.preventDefault();
  const [dx,dy]=delta.map(v=>v*(e.shiftKey?10:1));
  if(!pending&&!e.repeat)record();
  if(e.altKey){
    rect.width=limit(rect.width+dx,Math.min(original.width,6),original.width-rect.x);
    rect.height=limit(rect.height+dy,Math.min(original.height,6),original.height-rect.y);
  }else{
    rect.x=limit(rect.x+dx,0,original.width-rect.width);
    rect.y=limit(rect.y+dy,0,original.height-rect.height);
  }
  if(pending)outline(rect);else {draw();outline();updateButtons();}
});

function dirty(){return !!pending||JSON.stringify(items)!==saved;}
function replaceImage(canvas,sample){
  cancelGesture();
  if(original)original.width=original.height=1;
  previewImage=null;
  surface.classList.toggle('portrait',canvas.height>1.2*canvas.width);
  original=canvas;imageVersion++;items=[];saved='[]';selected=pending=null;
  past.length=0;future.length=0;tool='box';
  $('kind').textContent=sample?'Example':canvas.width+' × '+canvas.height;
  $('example').hidden=sample;
  $('formats').hidden=!sample;
  fit();notes.replaceChildren();outline();updateButtons();tell(instructions());
}
function mayReplace(){return !dirty()||confirm('Discard your unsaved changes and open another image?');}
function sample(){
  if(busy||!mayReplace())return;
  replaceImage(drawSession(document.createElement('canvas')),true);
}
$('example').onclick=sample;
$('choose').onclick=()=>$('file').click();

async function open(file){
  if(busy||!file)return;
  if(file.size>24*1024*1024){tell('Use a screenshot under 24 MB.');return;}
  busy=true;updateButtons();
  let bitmap;
  try{
    const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const sig=(start,...bytes)=>bytes.every((v,i)=>b[start+i]===v);
    const png=sig(0,137,80,78,71,13,10,26,10);
    const jpg=sig(0,255,216,255);
    const webp=sig(0,82,73,70,70)&&sig(8,87,69,66,80);
    if(!(png||jpg||webp)){tell('Choose a PNG, JPEG or WebP screenshot.');return;}
    tell('Opening image…');
    bitmap=await createImageBitmap(file);
    const {width,height}=bitmap;
    if(width<12||height<12){tell('That image is too small to mark.');return;}
    const ratio=Math.min(1,8192/Math.max(width,height),Math.sqrt(9000000/(width*height)));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.floor(width*ratio));canvas.height=Math.max(1,Math.floor(height*ratio));
    if(canvas.width<12||canvas.height<12){tell('Use a less narrow screenshot.');return;}
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    if(!mayReplace()){tell(instructions());return;}
    replaceImage(canvas,false);
    if(ratio<1)tell('Scaled to fit this browser review. Use the desktop apps for larger captures.');
  }catch{tell('Could not read the image. Try a PNG or JPEG.');}
  finally{bitmap?.close();busy=false;updateButtons();}
}
$('file').onchange=e=>{
  const file=e.target.files[0];e.target.value='';open(file);
};
document.addEventListener('paste',e=>{
  if(e.target.matches('textarea,input')||$('guide').open)return;
  const file=e.clipboardData?.files[0];
  if(file){e.preventDefault();open(file);}
});
document.addEventListener('dragover',e=>{
  e.preventDefault();
  if(e.dataTransfer.types.includes('Files')&&!$('guide').open)$('drop').hidden=false;
});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').hidden=true;});
document.addEventListener('drop',e=>{
  e.preventDefault();$('drop').hidden=true;
  if(!$('guide').open)open(e.dataTransfer.files[0]);
});

connectContextControls(transfer);
$('save').onclick=()=>transfer('html');
async function transfer(mode){
  if(busy||!items.length||pending||gesture)return;
  const empty=items.find(item=>!item.text.trim());
  if(empty){
    notes.querySelector('[data-id="'+empty.id+'"] textarea').focus();
    tell('Add a note for each marked change.');return;
  }
  const data={
    screens:[{width:original.width,height:original.height,render:()=>markedImage(original)}],
    rows:items.map((item,i)=>({number:i+1,text:item.text.trim(),boxes:item.regions}))
  };
  const snapshot=JSON.stringify(items),version=imageVersion;
  const comment=items.map((item,i)=>(i+1)+'. '+item.text.trim()).join('\n');
  busy=true;updateButtons();
  try{
    if(mode==='image'){
      await copyContextImage(()=>contextPng(data),navigator.clipboard);
      tell('Context copied. Paste it in your coding chat.');
      return;
    }
    if(mode==='text'){
      if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable. Save a PNG instead.');
      await navigator.clipboard.writeText(instructionText(data));
      tell('Instructions copied.');
      return;
    }
    if(mode==='save'){
      downloadContext(await contextPng(data));
      if(imageVersion===version)saved=snapshot;
      tell('Saved UI-changes.png with your numbered instructions.');
      return;
    }
    const full=markedImage(original);
    const annotatedBlob=await new Promise(resolve=>full.toBlob(resolve,'image/png'));
    full.width=full.height=1;
    const blob=await buildReviewFile({name:'Screenshot review'},[{comment,annotatedBlob}]);
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download='Screenshot-review.html';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    if(imageVersion===version)saved=snapshot;
    tell(dirty()?'You have changes since this export.':'Open Screenshot-review.html before sharing it.');
  }catch(error){tell(mode==='html'?'Could not save. Try a smaller screenshot.':error.message||'Try saving a PNG.');}
  finally{busy=false;updateButtons();}
}
$('help').onclick=()=>$('guide').showModal();
$('close').onclick=()=>$('guide').close();
window.addEventListener('beforeunload',e=>{
  if(dirty()){e.preventDefault();e.returnValue=true;}
});
sample();
