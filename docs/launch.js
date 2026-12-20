import {drawSession,dimensions,sourceBox as cta,target} from './scene.js';
import {renderAnnotationImage} from './lib/annotation-render.js';
import {contextPng,copyContextImage,downloadContext} from './lib/context-card.js';

const get=id=>document.getElementById(id);
const parts=location.pathname.split('/').filter(Boolean);
const owner=location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
const repo=owner && parts[0] ? 'https://github.com/'+owner+'/'+parts[0] : '';
const routes={
  repo:'',privacy:'/blob/main/PRIVACY.md',issues:'/issues',license:'/blob/main/LICENSE',
  releases:'/releases/latest',chrome:'/releases/latest/download/annotator-desk-chrome.zip',
  windows:'/releases/latest/download/annotator-desk-windows-x64.zip'
};
for(const link of document.querySelectorAll('[data-link]')){
  if(repo)link.href=repo+routes[link.dataset.link];
  else link.href=link.dataset.link==='privacy'?'../PRIVACY.md':'../';
}

const original=drawSession(get('postcard'));
const end={...target};
const handle=get('handle'),frame=get('board'),hint=get('tip');
let drag;
function paint() {
  get('destination').setAttribute('transform','translate('+end.x+' '+end.y+')');
  const x=cta.x+cta.width/2,y=cta.y+cta.height/2,dx=end.x-cta.x,dy=end.y-cta.y;
  const inset=Math.max(1,Math.abs(dx)/(cta.width/2),Math.abs(dy)/(cta.height/2));
  const a=1/inset;
  get('line').setAttribute('d',inset<=2?'':'M'+(x+dx*a)+' '+(y+dy*a)+'L'+(x+dx*(1-a))+' '+(y+dy*(1-a)));
  handle.style.width=100*cta.width/dimensions.width+'%';
  handle.style.height=100*cta.height/dimensions.height+'%';
  handle.style.left=100*end.x/dimensions.width+'%';
  handle.style.top=100*(end.y+cta.height/2)/dimensions.height+'%';
  handle.style.transform='translateY(-50%)';
}
function move(x,y) {
  end.x=Math.round(Math.max(3,Math.min(dimensions.width-end.width-3,x)));
  end.y=Math.round(Math.max(3,Math.min(dimensions.height-end.height-3,y)));
  paint();
  hint.textContent='Position set. Edit the instruction or copy the image.';
}
function point(event) {
  const box=frame.getBoundingClientRect();
  return {x:(event.clientX-box.left)*dimensions.width/box.width,y:(event.clientY-box.top)*dimensions.height/box.height};
}
handle.addEventListener('pointerdown',event=>{
  if (event.button || drag) return;
  const p=point(event);
  drag={id:event.pointerId,x:p.x-end.x,y:p.y-end.y};
  handle.setPointerCapture(event.pointerId);
});
const reposition=event=>{
  if (event.pointerId!==drag?.id) return;
  const p=point(event);
  move(p.x-drag.x,p.y-drag.y);
};
handle.addEventListener('pointermove',reposition);
handle.addEventListener('pointerup',reposition);
handle.addEventListener('lostpointercapture',()=>{drag=null;});
handle.addEventListener('keydown',event=>{
  const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
  if (!Array.isArray(delta)) return;
  event.preventDefault();
  move(end.x+delta[0]*(event.shiftKey?30:5),end.y+delta[1]*(event.shiftKey?30:5));
});
get('reset').onclick=()=>{
  Object.assign(end,target);
  get('instruction').value=get('instruction').defaultValue;
  hint.textContent='Drag the blue box to place the playback controls.';
  paint();
};
async function share(copy){
  const text=get('instruction').value.trim();
  if(!text){hint.textContent='Add an instruction first.';get('instruction').focus();return;}
  const boxes=[{...cta,moveRole:'source',groupId:'one'},{...end,moveRole:'destination',groupId:'one'}];
  const data={
    rows:[{number:1,text,boxes}],
    screens:[{...dimensions,render:()=>renderAnnotationImage(original,boxes,{},new Map([['one',1]]))}]
  };
  get('sample').disabled=get('copy').disabled=true;
  try{
    if(copy)await copyContextImage(()=>contextPng(data),navigator.clipboard);
    else downloadContext(await contextPng(data));
    hint.textContent=copy?'Copied. Paste the PNG into your coding chat.':'Attach UI-changes.png to a chat that accepts images.';
  }catch{hint.textContent='Clipboard unavailable. Save the PNG to attach it.';}
  finally{get('sample').disabled=get('copy').disabled=false;}
}
get('sample').onclick=()=>share(false);
get('copy').onclick=()=>share(true);
paint();
