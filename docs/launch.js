import {drawPostcard,dimensions,cta,target} from './scene.js';
import {renderAnnotationImage} from './lib/annotation-render.js';
import {buildReviewFile} from './lib/review-file.js';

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

const original=drawPostcard(get('postcard'));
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
  hint.textContent='Destination set. Edit the note, then save your sample.';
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
  hint.textContent='Drag the blue box to show where the button goes.';
  paint();
};
get('sample').onclick=async()=>{
  const button=get('sample');
  const instruction=get('instruction').value.trim();
  if(!instruction){hint.textContent='Write a note for the reviewer.';get('instruction').focus();return;}
  button.disabled=true;
  try{
    const regions=[{...cta,moveRole:'source',groupId:'one'},{...end,moveRole:'destination',groupId:'one'}];
    const result=renderAnnotationImage(original,regions,{},new Map([['one',1]]));
    const annotatedBlob=await new Promise(resolve=>result.toBlob(resolve));
    const file=await buildReviewFile({name:'Travel page'},[{comment:'1. '+instruction,annotatedBlob}]);
    const link=document.createElement('a');
    link.href=URL.createObjectURL(file);link.download='Travel-page-review.html';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    hint.textContent='Open Travel-page-review.html in a browser to read it.';
  }catch{
    hint.textContent='Unable to export. Try opening this demo in a desktop browser.';
  }finally{button.disabled=false;}
};
paint();
