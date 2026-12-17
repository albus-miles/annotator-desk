import { getReviewSession,saveDesignSession,reviewItemFingerprint,downloadDesignBlob,canvasBlob } from '../src/design-sessions.js';
import { renderReviewPair } from '../src/mockup-render.js';

const id=new URL(location.href).searchParams.get('session'),captureId=id?.startsWith('review-')?id.slice(7):null;
const byId=id=>document.querySelector('#'+id),urls=new Map();let session,writeChain=Promise.resolve(),revision=0,refreshing=false;
for(const control of document.querySelectorAll('button,select,input'))control.disabled=true;
const status=text=>{byId('status').textContent=text;},name=shot=>shot.name||shot.displayName||shot.pageTitle||'Screenshot';
const isMockup=shot=>shot?.imageRole==='proposed'||shot?.derivedType==='manual-mockup'||shot?.originalSourceRole==='proposed';
const selected=key=>session?.screenshots.find(shot=>shot.id===session[key]);
function referenceBoxes(original){
  if(!original||session.showReferences===false)return[];const sourceId=original.sourceScreenshotId||original.id,result=[];
  for(const item of session.items){const image=(item.sourceImages||[]).find(image=>image.id===sourceId);
    if(image&&(image.width!==original.width||image.height!==original.height))continue;
    if(!image&&original.reviewEvidence)continue;
    for(const box of item.boxes||[]){if(box.screenshotId!==sourceId||![box.x,box.y,box.width,box.height].every(Number.isFinite)||box.width<=0||box.height<=0||box.x<0||box.y<0||box.x+box.width>original.width+.01||box.y+box.height>original.height+.01)continue;
      result.push({...box,number:item.number||session.items.indexOf(item)+1,color:box.moveRole==='destination'?'#6f9cff':box.action==='keep'?'#e4bc52':'#ff5c3b'});
    }
  }return result;
}
function renderReferences(){
  const original=selected('originalId'),svg=byId('referenceBoxes');svg.replaceChildren();if(!original)return;
  svg.setAttribute('viewBox',`0 0 ${original.width} ${original.height}`);const ns='http://www.w3.org/2000/svg',scale=original.width/Math.max(1,byId('originalImage').getBoundingClientRect().width||original.width);
  const add=(tag,attrs,parent=svg)=>{const node=document.createElementNS(ns,tag);for(const[key,value]of Object.entries(attrs))node.setAttribute(key,String(value));parent.append(node);return node;};
  for(const ref of referenceBoxes(original)){add('rect',{class:'reference-box',x:ref.x,y:ref.y,width:ref.width,height:ref.height,fill:'none',stroke:ref.color,'stroke-width':2,'stroke-dasharray':'8 5','vector-effect':'non-scaling-stroke'});
    const x=Math.max(0,Math.min(ref.x,original.width-30*scale)),y=Math.max(0,ref.y-22*scale);add('rect',{x,y,width:30*scale,height:20*scale,rx:3*scale,fill:ref.color});const text=add('text',{x:x+6*scale,y:y+14*scale,fill:'white','font-size':13*scale,'font-family':'Segoe UI,Arial,sans-serif','font-weight':700});text.textContent=ref.number;
  }
}
function imageUrl(shot){if(!shot)return'';const blob=shot.baseBlob||shot.originalBlob,old=urls.get(shot.id);if(old?.blob===blob)return old.url;if(old)URL.revokeObjectURL(old.url);const url=URL.createObjectURL(blob);urls.set(shot.id,{blob,url});return url;}
function persist(){if(!session)return;const own=++revision;status('Saving review…');writeChain=saveDesignSession(session).then(()=>{if(own===revision)status('Review saved locally');}).catch(()=>status('Review save failed. Keep this tab open and change an item to retry.'));}
function counts(){
  const tally={pending:0,done:0,wrong:0,missing:0};
  for (const item of session.items) tally[session.decisions[item.groupId]?.status||'pending']++;
  const summary=[tally.done+' of '+session.items.length+' done'];
  for (const key of ['wrong','missing','pending']) if (tally[key]) summary.push(tally[key]+' '+key);
  byId('reviewCounts').textContent=summary.join(' · ');
}
function imageOptions(){for(const[key,field]of[['originalId','originalSelect'],['updatedId','updatedSelect']]){const select=byId(field);select.replaceChildren(...session.screenshots.map(shot=>new Option(`${name(shot)}${isMockup(shot)?' [Proposed mockup]':''}${shot.reviewEvidence?' [Prior evidence]':''}`,shot.id)));select.value=session[key];}}
function renderImages(){
  const original=selected('originalId'),updated=selected('updatedId');if(!original||!updated)return;
  const a=imageUrl(original),b=imageUrl(updated);
  for(const id of ['originalImage','sliderOriginal'])byId(id).src=a;for(const id of ['updatedImage','sliderUpdated'])byId(id).src=b;
  byId('originalCaption').textContent=`Original · ${name(original)} · ${original.width||'?'} × ${original.height||'?'}`;
  byId('updatedCaption').textContent=`Updated · ${name(updated)} · ${updated.width||'?'} × ${updated.height||'?'}`;
  const mismatch=original.width!==updated.width||original.height!==updated.height;
  const warnings=[];if(isMockup(updated))warnings.push('This proposed mockup is not a captured implementation. Choose an update for Done.');
  if(original.id===updated.id)warnings.push('Same image on both sides. Choose an update to compare.');
  if(mismatch)warnings.push('Different dimensions. Reveal needs matching sizes.');
  if(session.showReferences!==false&&original.reviewEvidence&&!referenceBoxes(original).length&&session.items.some(item=>(item.boxes||[]).some(box=>box.screenshotId===(original.sourceScreenshotId||original.id))))warnings.push('Reference boxes are hidden on this prior-sized image because its dimensions differ from the current source.');
  byId('comparisonWarning').hidden=!warnings.length;byId('comparisonWarning').textContent=warnings.join(' ');
  const slider=session.mode==='slider'&&!mismatch;byId('sideView').hidden=slider;byId('sliderView').hidden=!slider;byId('sliderControls').hidden=!slider;
  byId('viewMode').querySelector('[value="slider"]').disabled=mismatch;
  byId('viewMode').value=slider?'slider':'side';byId('overlayPanel').style.width=`${original.width||1000}px`;
  byId('reveal').value=String(session.slider);byId('updatedLayer').style.clipPath=`inset(0 ${100-session.slider}% 0 0)`;byId('sliderLine').style.left=`${session.slider}%`;
  byId('showReferences').closest('label').hidden=slider;
  byId('showReferences').checked=session.showReferences!==false;renderReferences();
}
function filterItems() {
  const filter = byId('stateFilter').value;
  let shown = 0;
  for (const item of byId('reviewItems').children) {
    item.hidden = filter !== 'all' && item.dataset.state !== filter;
    if (!item.hidden) shown++;
  }
  byId('reviewEmpty').hidden = !!shown;
}
byId('stateFilter').onchange=filterItems;
function renderItems(){
  byId('reviewItems').replaceChildren(...session.items.map(item=>{
    const decision=session.decisions[item.groupId]||{status:'pending',note:'',fingerprint:reviewItemFingerprint(item)};session.decisions[item.groupId]=decision;
    const card=document.createElement('article');card.className='review-item';card.dataset.groupId=item.groupId;card.dataset.state=decision.status;
    const title=document.createElement('h3');title.textContent=`Item ${item.number||session.items.indexOf(item)+1}`;
    const text=document.createElement('p');text.textContent=item.instruction||item.text||'Marked change';
    const select=document.createElement('select');select.setAttribute('aria-label',`Review status for item ${item.number||session.items.indexOf(item)+1}`);
    for(const[value,label]of[['pending','Pending'],['done','Done'],['wrong','Wrong'],['missing','Missing']])select.add(new Option(label,value));select.value=decision.status;
    const note=document.createElement('textarea');note.maxLength=2000;note.placeholder='Note…';note.value=decision.note||'';note.setAttribute('aria-label',`Review note for item ${item.number||session.items.indexOf(item)+1}`);
    const stale=document.createElement('div');stale.className='stale';stale.hidden=!decision.stale;stale.textContent='Instruction changed — review again';
    const evidence=document.createElement('small');evidence.className='review-evidence';
    function evidenceText(){const own=session.decisions[item.groupId];evidence.textContent=own?.updatedScreenshotId?`Reviewed against: ${name(session.screenshots.find(shot=>shot.id===own.updatedScreenshotId)||{pageTitle:own.updatedScreenshotId})}`:'';}
    function change(event){
      const statusChanged=event.target===select;
      if(statusChanged&&select.value==='done'&&isMockup(selected('updatedId'))){select.value=decision.status;status('Choose a captured implementation before marking Done.');return;}
      const prior=session.decisions[item.groupId];
      session.decisions[item.groupId]={...prior,status:select.value,note:note.value,fingerprint:reviewItemFingerprint(item),manual:true,stale:false,
        ...(statusChanged?{originalScreenshotId:session.originalId,updatedScreenshotId:session.updatedId,evidenceRole:isMockup(selected('updatedId'))?'proposed':selected('updatedId')?.imageRole||'captured',reviewedAt:new Date().toISOString()}:{noteUpdatedAt:new Date().toISOString()})};
      decision.status=select.value;decision.note=note.value;stale.hidden=true;evidenceText();counts();card.dataset.state=select.value;if(statusChanged)filterItems();persist();
    }
    select.addEventListener('change',change);note.addEventListener('input',change);evidenceText();card.append(title,text,select,note,stale,evidence);return card;
  }));counts();filterItems();
}
for(const[field,key]of[['originalSelect','originalId'],['updatedSelect','updatedId']])byId(field).addEventListener('change',event=>{session[key]=event.target.value;renderImages();persist();});
byId('viewMode').addEventListener('change',event=>{session.mode=event.target.value;renderImages();persist();});
byId('reveal').addEventListener('input',event=>{session.slider=Number(event.target.value);byId('updatedLayer').style.clipPath=`inset(0 ${100-session.slider}% 0 0)`;byId('sliderLine').style.left=`${session.slider}%`;});
byId('reveal').addEventListener('change',persist);
const overlay=byId('overlayPanel');
function revealAt(event) {
  const rect=overlay.getBoundingClientRect();
  if (!rect.width) return;
  byId('reveal').value=String(Math.round(100*(event.clientX-rect.left)/rect.width));
  byId('reveal').dispatchEvent(new Event('input'));
}
overlay.addEventListener('pointerdown',event=>{
  if (event.button!==0 || !event.isPrimary || !session) return;
  event.preventDefault();
  overlay.setPointerCapture(event.pointerId);revealAt(event);
});
overlay.addEventListener('pointermove',event=>{
  if (overlay.hasPointerCapture(event.pointerId)) revealAt(event);
});
overlay.addEventListener('pointerup',event=>{
  if (overlay.hasPointerCapture(event.pointerId)) revealAt(event);
});
overlay.addEventListener('lostpointercapture',()=>{if(session)persist();});
byId('showReferences').addEventListener('change',event=>{session.showReferences=event.target.checked;renderImages();persist();});
window.addEventListener('resize',()=>{if(session)renderReferences();});
byId('addUpdated').addEventListener('click',()=>byId('updatedFile').click());
byId('updatedFile').addEventListener('change',async()=>{
  const[file]=byId('updatedFile').files;byId('updatedFile').value='';if(!file)return;byId('addUpdated').disabled=true;
  try{const bitmap=await createImageBitmap(file),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Could not read image.'))));
    const shot={id:`review-upload-${crypto.randomUUID()}`,name:file.name||'Updated screenshot',pageTitle:file.name||'Updated screenshot',baseBlob:blob,originalBlob:blob,width:canvas.width,height:canvas.height,reviewUpload:true,imageRole:'updated',capturedAt:new Date().toISOString()};
    session.screenshots.push(shot);session.updatedId=shot.id;imageOptions();renderImages();persist();
  }catch(error){status(error.message||'Could not open updated screenshot.');}finally{byId('addUpdated').disabled=false;}
});
byId('exportReport').addEventListener('click',async()=>{
  byId('exportReport').disabled=true;try{await writeChain;const report={format:'Annotator manual implementation review',captureId:session.captureId,exportedAt:new Date().toISOString(),manual:true,
    items:session.items.map(item=>({groupId:item.groupId,number:item.number,text:item.instruction||item.text,decision:session.decisions[item.groupId]})),
    images:session.screenshots.map(shot=>({id:shot.id,name:name(shot),width:shot.width,height:shot.height,role:shot.imageRole||'captured'}))};
    await downloadDesignBlob(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),`Annotator Desk/review-${Date.now()}.json`);status('Manual review report exported.');
  }catch(error){status(error.message||'Could not export review report.');}finally{byId('exportReport').disabled=false;}
});
byId('exportComparison').addEventListener('click',async()=>{
  if(!session)return;byId('exportComparison').disabled=true;let a,b;
  try{const original=selected('originalId'),updated=selected('updatedId'),references=referenceBoxes(original);a=await createImageBitmap(original.baseBlob||original.originalBlob);b=await createImageBitmap(updated.baseBlob||updated.originalBlob);
    await downloadDesignBlob(await canvasBlob(renderReviewPair(a,b,{originalName:name(original),updatedName:name(updated),originalRole:isMockup(original)?'proposed':original.imageRole,updatedRole:isMockup(updated)?'proposed':updated.imageRole,references})),`Annotator Desk/manual-comparison-${Date.now()}.png`);status('Labeled comparison exported.');
  }catch(error){status(error.message||'Could not export comparison.');}finally{a?.close();b?.close();byId('exportComparison').disabled=false;}
});
async function refresh(){
  if(refreshing)return;refreshing=true;
  try{const next=await getReviewSession(captureId);if(!next)throw new Error('This review is unavailable. Open it from an annotation.');
    // Keep any current manual edit even if a preceding disk write failed.
    if(session){
      const needed=new Set(Object.values(session.decisions||{}).flatMap(decision=>[decision.originalScreenshotId,decision.updatedScreenshotId]).filter(Boolean)),images=new Map(next.screenshots.map(shot=>[shot.id,shot]));
      for(const shot of session.screenshots)if((shot.reviewUpload||shot.reviewEvidence||needed.has(shot.id))&&!images.has(shot.id))images.set(shot.id,{...shot,reviewEvidence:!shot.reviewUpload});
      next.screenshots=[...images.values()];
      for(const key of ['originalId','updatedId'])if(session.screenshots.find(shot=>shot.id===session[key])?.reviewUpload&&images.has(session[key]))next[key]=session[key];
      for(const item of next.items){const own=session.decisions[item.groupId];if(own?.fingerprint===reviewItemFingerprint(item))next.decisions[item.groupId]=own;}
    }
    session=next;for(const control of document.querySelectorAll('button,select,input'))control.disabled=false;imageOptions();renderImages();renderItems();persist();
  }catch(error){status(error.message);}finally{refreshing=false;}
}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(sender.id===chrome.runtime.id&&message?.type==='design-session-probe'&&message.kind==='review'&&message.sessionId===id){chrome.tabs.getCurrent().then(tab=>sendResponse({sessionId:id,tabId:tab?.id}));return true;}
  if(sender.id!==chrome.runtime.id||message?.type!=='design-review-refresh'||message.sessionId!==id)return false;
  refresh().then(()=>sendResponse({ok:true}));return true;
});
window.addEventListener('pagehide',()=>{for(const{url}of urls.values())URL.revokeObjectURL(url);});
await refresh();
