import { createId, getActiveSession, getSetting, saveCapture } from './db.js';

const DB='annotator-design-sessions';let opening;const writes=new Map();
function database(){
  if(!opening)opening=new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,1);let failed=false;
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('sessions'))request.result.createObjectStore('sessions',{keyPath:'id'});};
    request.onerror=()=>reject(request.error||new Error('Design storage unavailable.'));
    request.onblocked=()=>{failed=true;reject(new Error('Close older design tabs and try again.'));};
    request.onsuccess=()=>{if(failed){request.result.close();return;}const db=request.result;db.onversionchange=()=>{db.close();opening=null;};resolve(db);};
  }).catch(error=>{opening=null;throw error;});return opening;
}
async function transaction(mode,operation){const db=await database();return new Promise((resolve,reject)=>{
  const tx=db.transaction('sessions',mode);let value;tx.oncomplete=()=>resolve(value);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('Design session could not be saved.'));
  try{operation(tx.objectStore('sessions'),result=>{value=result;});}catch(error){tx.abort();reject(error);}
});}
export async function getDesignSession(id){await writes.get(id)?.catch(()=>{});return transaction('readonly',(store,result)=>{const request=store.get(id);request.onsuccess=()=>result(request.result||null);});}
export function saveDesignSession(record){
  if(!record?.id||!['mockup','review','review-source'].includes(record.kind))return Promise.reject(new Error('Invalid design session.'));
  const snapshot=structuredClone({...record,updatedAt:new Date().toISOString(),schemaVersion:1});
  const next=(writes.get(record.id)||Promise.resolve()).catch(()=>{}).then(()=>transaction('readwrite',store=>store.put(snapshot)));
  writes.set(record.id,next);void next.finally(()=>{if(writes.get(record.id)===next)writes.delete(record.id);}).catch(()=>{});return next;
}
async function findOpenDesignTab(kind,id){
  try{const response=await chrome.runtime.sendMessage({type:'design-session-probe',kind,sessionId:id});if(response?.sessionId===id&&Number.isInteger(response.tabId)){return await chrome.tabs.get(response.tabId);}}catch{}
  return null;
}
async function imageHash(blob){return[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
async function reviewSnapshot(shot){
  const blob=shot.baseBlob||shot.originalBlob;if(!(blob instanceof Blob))throw new Error('A review image is unavailable.');
  const hash=await imageHash(blob),bitmap=await createImageBitmap(blob),width=bitmap.width,height=bitmap.height;bitmap.close();
  return{...shot,id:`review-image-${shot.id}-${hash}`,sourceScreenshotId:shot.id,originalSourceScreenshotId:shot.sourceScreenshotId||shot.originalSourceScreenshotId,
    originalSourceImageHash:shot.sourceImageHash,sourceImageHash:hash,reviewSnapshot:true,reviewEvidence:false,baseBlob:blob,width,height};
}
async function openPage(kind,id){
  const url=new URL(chrome.runtime.getURL(`pages/${kind}.html`));url.searchParams.set('session',id);
  const existing=await findOpenDesignTab(kind,id)||(await chrome.tabs.query({})).find(tab=>tab.url===url.toString());
  if(existing){await chrome.tabs.update(existing.id,{active:true});await chrome.windows.update(existing.windowId,{focused:true});return{id,tabId:existing.id};}
  const tab=await chrome.tabs.create({url:url.toString()});return{id,tabId:tab.id};
}
export async function openMockup({captureId,editorTabId,screenshot}){
  if(!captureId||!screenshot?.id||!(screenshot.baseBlob||screenshot.originalBlob))throw new Error('Choose a screenshot first.');
  const shot={...screenshot,baseBlob:screenshot.baseBlob||screenshot.originalBlob};
  if(!shot.width||!shot.height){const bitmap=await createImageBitmap(shot.baseBlob);shot.width=bitmap.width;shot.height=bitmap.height;bitmap.close();}
  const sourceHash=await imageHash(shot.baseBlob);
  const id=`mockup-${captureId}-${screenshot.id}-${sourceHash}`;
  const target=new URL(chrome.runtime.getURL('pages/mockup.html'));target.searchParams.set('session',id);
  const existing=await findOpenDesignTab('mockup',id)||(await chrome.tabs.query({})).find(tab=>tab.url===target.toString());
  if(existing){await chrome.tabs.update(existing.id,{active:true});await chrome.windows.update(existing.windowId,{focused:true});return{id,tabId:existing.id};}
  const old=await getDesignSession(id);
  const same=old&&old.screenshot?.width===shot.width&&old.screenshot?.height===shot.height&&old.screenshot?.baseBlob?.size===shot.baseBlob.size;
  const record=same?{...old,editorTabId}:{id,kind:'mockup',captureId,editorTabId,sourceImageHash:sourceHash,screenshot:shot,state:{pieces:[],masks:[],selectedId:null,fill:'#ffffff'},history:[],historyIndex:0};
  await saveDesignSession(record);return openPage('mockup',id);
}
export async function openReview({captureId,editorTabId,screenshots,items}){
  if(!captureId||!screenshots?.length)throw new Error('Add screenshots before reviewing.');
  const id=`review-${captureId}`,sourceShots=screenshots.map(shot=>({...shot})),sourceItems=structuredClone(items||[]),snapshots=[];
  for(const shot of sourceShots)snapshots.push(await reviewSnapshot(shot));
  await saveDesignSession({id:`review-source-${captureId}`,kind:'review-source',captureId,editorTabId,
    screenshots:snapshots,items:sourceItems});
  try{await chrome.runtime.sendMessage({type:'design-review-refresh',sessionId:id});}catch{}
  return openPage('review',id);
}
export async function getReviewSession(captureId){
  const [old,input]=await Promise.all([getDesignSession(`review-${captureId}`),getDesignSession(`review-source-${captureId}`)]);
  if(!input)return old;
  const referenced=new Set(Object.values(old?.decisions||{}).flatMap(decision=>[decision.originalScreenshotId,decision.updatedScreenshotId]).filter(Boolean));
  const current=new Set(input.screenshots.map(shot=>shot.id));
  const merged=new Map((old?.screenshots||[]).filter(shot=>shot.reviewUpload||shot.reviewEvidence||referenced.has(shot.id)).map(shot=>[shot.id,{...shot,reviewEvidence:!shot.reviewUpload&&!current.has(shot.id)}]));for(const shot of input.screenshots)merged.set(shot.id,shot);
  const shots=[...merged.values()],decisions={};
  for(const item of input.items)if(item.groupId){const prior=old?.decisions?.[item.groupId],fingerprint=reviewItemFingerprint(item);decisions[item.groupId]=prior?.fingerprint===fingerprint?prior:{status:'pending',note:prior?.note||'',fingerprint,stale:!!prior};}
  return{...old,id:`review-${captureId}`,kind:'review',captureId,editorTabId:input.editorTabId,screenshots:shots,items:input.items,decisions,
    originalId:shots.some(shot=>shot.id===old?.originalId)?old.originalId:shots.find(shot=>!shot.reviewUpload)?.id||shots[0].id,
    updatedId:shots.some(shot=>shot.id===old?.updatedId)?old.updatedId:shots.find(shot=>shot.reviewUpload)?.id||shots[1]?.id||shots[0].id,mode:old?.mode||'side',slider:old?.slider??50};
}
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));return value;}
export function reviewItemFingerprint(item){
  const options=structuredClone(item.options||{});delete options.changeId;delete options.review;delete options.destinationLabel;
  const box=shape=>Object.fromEntries(['screenshotId','x','y','width','height','moveRole','action','treatment'].filter(key=>shape?.[key]!==undefined).map(key=>[key,shape[key]]));
  const boxes=(item.boxes||[]).map(box).sort((a,b)=>JSON.stringify(canonical(a)).localeCompare(JSON.stringify(canonical(b))));
  const sourceImages=[...new Map((item.sourceImages||[]).map(image=>[image.id,{id:image.id,width:image.width,height:image.height}])).values()].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return JSON.stringify(canonical({text:item.text??item.instruction??'',type:item.type||'region',options,boxes,sourceImages,move:item.move?{source:box(item.move.source),destination:box(item.move.destination)}:null}));
}
export async function getReviewExport(captureId,items){
  const old=await getDesignSession(`review-${captureId}`),decisions={},evidence=new Map();
  if(!old)return{decisions:null,evidence:[]};
  const shots=new Map((old.screenshots||[]).filter(shot=>shot.baseBlob instanceof Blob||shot.originalBlob instanceof Blob).map(shot=>[shot.id,shot]));
  for(const item of items||[]){if(!item.groupId)continue;const fingerprint=reviewItemFingerprint(item),prior=old.decisions?.[item.groupId];
    const ids=[prior?.originalScreenshotId,prior?.updatedScreenshotId].filter(Boolean),updated=shots.get(prior?.updatedScreenshotId);
    const judged=['done','wrong','missing'].includes(prior?.status),proposed=updated?.imageRole==='proposed'||updated?.derivedType==='manual-mockup'||updated?.originalSourceRole==='proposed';
    const valid=prior?.fingerprint===fingerprint&&['pending','done','wrong','missing'].includes(prior.status)&&(!judged||(prior.manual===true&&!!prior.originalScreenshotId&&!!prior.updatedScreenshotId))&&!(prior.status==='done'&&proposed)&&ids.every(id=>shots.has(id));
    decisions[item.groupId]=valid?structuredClone(prior):{status:'pending',note:prior?.note||'',fingerprint,stale:!!prior,...(prior&&ids.some(id=>!shots.has(id))?{staleReason:'review-image-unavailable'}:{})};
    if(valid)for(const id of ids)evidence.set(id,shots.get(id));
  }
  return{decisions,evidence:[...evidence.values()].map(shot=>structuredClone(shot))};
}
export async function getReviewDecisions(captureId,items){return(await getReviewExport(captureId,items)).decisions;}
export async function getReviewEvidence(captureId,items){return(await getReviewExport(captureId,items)).evidence;}
export async function appendProposedCapture(session,blob){
  const list=await getActiveSession(),id=createId('capture'),bitmap=await createImageBitmap(blob),width=bitmap.width,height=bitmap.height;bitmap.close();
  const shot={id,originalBlob:blob,width,height,pageTitle:`Proposed layout — ${session.screenshot.pageTitle||'Mockup'}`,displayName:'Proposed layout',
    name:'Proposed layout',url:session.screenshot.url||'',capturedAt:new Date().toISOString(),imageRole:'proposed',derivedType:'manual-mockup',sourceScreenshotId:session.screenshot.id,sourceImageHash:session.sourceImageHash};
  const capture={...shot,sessionId:list.id};await saveCapture(capture);
  try{
    const editor=(await chrome.tabs.query({})).find(tab=>{try{return tab.url?.startsWith(chrome.runtime.getURL('pages/editor.html?'))&&new URL(tab.url).searchParams.get('capture')===session.captureId;}catch{return false;}});
    const active=await getSetting('activeCaptureEditor');
    const editorTabId=editor?.id||(active?.captureId===session.captureId?active.tabId:null)||session.editorTabId;
    const response=await chrome.runtime.sendMessage({type:'append-capture',editorCaptureId:session.captureId,editorTabId,captureId:id});
    if(response?.accepted){const tab=await chrome.tabs.update(editorTabId,{active:true});await chrome.windows.update(tab.windowId,{focused:true});return{id,appended:true};}
  }catch{}
  const original={...session.screenshot,id:`${id}-original`,originalBlob:session.screenshot.baseBlob||session.screenshot.originalBlob,imageRole:session.screenshot.imageRole==='proposed'||session.screenshot.derivedType==='manual-mockup'?'proposed':'original',originalSourceRole:session.screenshot.imageRole||'captured'};
  const proposed={...shot,sourceScreenshotId:original.id,originalSourceScreenshotId:shot.sourceScreenshotId};
  await saveCapture({...capture,sourceScreenshotId:original.id,originalSourceScreenshotId:shot.sourceScreenshotId,originalBlob:original.originalBlob,initialScreenshots:[original,proposed],initialActiveScreenshotId:proposed.id});
  const url=new URL(chrome.runtime.getURL('pages/editor.html'));url.searchParams.set('capture',id);await chrome.tabs.create({url:url.toString()});return{id,appended:false};
}
export function canvasBlob(canvas){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Could not encode image.')),'image/png'));}
export async function downloadDesignBlob(blob,filename){const url=URL.createObjectURL(blob);try{await chrome.downloads.download({url,filename,saveAs:false});}finally{setTimeout(()=>URL.revokeObjectURL(url),30000);}}
