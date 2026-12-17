import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { makeZip, storedEntries } from './archive-import-unit.mjs';

const root=path.resolve('.'),output=path.resolve('output/playwright/archive-drafts');await mkdir(output,{recursive:true});
const permissions=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));
assert(!permissions.permissions.includes('tabs'));assert(!permissions.host_permissions?.length);
const profile=await mkdtemp(path.join(tmpdir(),'annotator-archive-drafts-'));
const launchOptions={channel:'chromium',headless:true,viewport:{width:1440,height:1100},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']};
let browser=await chromium.launchPersistentContext(profile,launchOptions);
browser.setDefaultTimeout(20000);let page;const errors=[],checks=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  const fixture=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),exporter=await import('../src/export.js');const list=await db.createSession('Original untouched list');
    const image=async(w,h,color)=>{const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,w,h);return new Promise(resolve=>c.toBlob(resolve));};
    const full=await image(1000,650,'#eef3ff'),crop=await image(400,300,'#eef3ff'),second=await image(640,500,'#ffe0b0'),third=await image(320,200,'#c5f0d0');const at=new Date().toISOString();
    const shot=(id,originalBlob,baseBlob,width,height)=>({id,originalBlob,baseBlob,croppedBaseBlob:baseBlob,annotatedBlob:baseBlob,width,height,pageTitle:id,url:'https://example.com/'+id,capturedAt:at});
    const a=shot('same-shot',full,crop,400,300),b=shot('second-shot',second,second,640,500);
    b.referenceDisplay={name:'Full HD',width:1920,height:1080,browserZoom:1,capture:'responsive-viewport'};
    const shapes=[
      {type:'region',groupId:'region-1',screenshotId:a.id,x:10,y:20,width:380,height:240,treatment:'outline',boxConstraints:{aspectLocked:true}},
      {type:'region',groupId:'region-2',screenshotId:a.id,x:150,y:80,width:80,height:60,treatment:'outline',moveRole:'source'},
      {type:'region',groupId:'region-2',screenshotId:b.id,x:200,y:100,width:200,height:160,treatment:'outline',moveRole:'destination'},
      {type:'region',groupId:'region-3',screenshotId:b.id,x:20,y:250,width:180,height:90,treatment:'outline'}
    ];
    const grid={columns:4,rows:2,columnStops:[.2,.5,.8],columnLabels:['Monday','Tuesday','Wednesday','Thursday'],rowLabels:['Morning','Afternoon']};
    const comments=[{number:1,groupId:'region-1',text:'Keep these four days visible.',boxCount:1,type:'region',options:{changeId:'shared',grid}},
      {number:2,groupId:'region-2',text:'Move the panel.',boxCount:2,type:'move',options:{changeId:'move',sizing:'fit'},move:{source:shapes[1],destination:shapes[2]}},
      {number:3,groupId:'region-3',text:'Keep these four days visible.',boxCount:1,type:'region',options:{changeId:'shared',grid}}];
    const first={id:'original-note-1',sessionId:list.id,sequence:1,comment:'Original combined instruction',generalComment:'Page-wide context remains.',comments,annotations:shapes,screenshots:[a,b],originalBlob:full,croppedBaseBlob:crop,annotatedBlob:crop,pageTitle:'First page',url:a.url,capturedAt:at};
    const lastShot=shot('same-shot',third,third,320,200);
    const secondNote={id:'original-note-2',sessionId:list.id,sequence:2,comment:'Remove the marked item.',comments:[{number:1,groupId:'region-1',text:'',type:'remove',options:{changeId:'shared'},boxCount:1}],annotations:[{type:'region',action:'remove',groupId:'region-1',screenshotId:'same-shot',x:20,y:30,width:150,height:60,treatment:'outline'}],screenshots:[lastShot],originalBlob:third,annotatedBlob:third,pageTitle:'Second page',url:lastShot.url,capturedAt:at};
    const whole={id:'original-note-3',sessionId:list.id,sequence:3,comment:'Keep the whole page readable.',comments:[],annotations:[],originalBlob:third,annotatedBlob:third,pageTitle:'Whole page',url:'https://example.com/whole',capturedAt:at};
    await db.saveNote(first);const archive=await exporter.buildListArchive(list,[first,secondNote,whole]);
    return{listId:list.id,zip:[...new Uint8Array(await archive.blob.arrayBuffer())]};
  });
  const zipBytes=Buffer.from(fixture.zip),files=storedEntries(zipBytes),manifest=JSON.parse(files.find(([name])=>name==='manifest.json')[1]);
  assert(manifest.items[0].screenshots[0].base,'Exporter must include editable cropped bases');
  const deflated=makeZip(files);
  const imported=await page.evaluate(async bytes=>{
    const importer=await import('../src/import-archive.js'),drafts=await import('../src/editor-drafts.js'),db=await import('../src/db.js');
    const result=await importer.importAnnotatorArchive(new Blob([new Uint8Array(bytes)],{type:'application/zip'}),{filename:'review.zip'}),draft=await drafts.getEditorDraft(result.captureId);
    const dimensions=async blob=>{const bitmap=await createImageBitmap(blob);const size=[bitmap.width,bitmap.height];bitmap.close();return size;};
    return{result,state:{...draft.state,screenshots:draft.state.screenshots.map(({originalBlob,baseBlob,...shot})=>shot)},general:draft.generalComment,target:draft.targetListId,
      originalSize:await dimensions(draft.state.screenshots[0].originalBlob),baseSize:await dimensions(draft.state.screenshots[0].baseBlob),notes:(await db.listNotes(result.listId)).length,originalNotes:(await db.listNotes(draft.capture.sessionId)).length,summaries:await drafts.listEditorDrafts()};
  },[...deflated]);
  assert.equal(imported.result.itemCount,5);assert.equal(imported.result.screenshotCount,4);assert.equal(imported.state.shapes.length,6);
  assert.equal(imported.notes,0);assert.equal(imported.target,imported.result.listId);assert.deepEqual(imported.originalSize,[1000,650]);assert.deepEqual(imported.baseSize,[400,300]);
  assert.equal(new Set(imported.state.screenshots.map(shot=>shot.id)).size,4);
  assert.equal(imported.state.regionOptions['region-1'].changeId,imported.state.regionOptions['region-3'].changeId);
  assert.notEqual(imported.state.regionOptions['region-1'].changeId,imported.state.regionOptions['region-4'].changeId);
  assert.equal(imported.state.shapes[1].screenshotId,imported.state.screenshots[0].id);assert.equal(imported.state.shapes[2].screenshotId,imported.state.screenshots[1].id);
  assert.equal(imported.state.comments['region-5'],'Keep the whole page readable.');assert(imported.general.includes('Page-wide context remains.'));
  assert.deepEqual(imported.state.regionOptions['region-1'].grid.columnStops,[.2,.5,.8]);assert.equal(imported.state.regionOptions['region-1'].grid.columnLabels[0],'Monday');
  assert.deepEqual(imported.state.shapes[0].boxConstraints,{aspectLocked:true});assert.equal(imported.state.screenshots[1].referenceDisplay.name,'Full HD');
  pass('Deflated multi-note import preserves crop/original pixels, ordered items, ID collisions, linked targets, Move pairs, grids/labels, locks and display metadata');

  const draftChecks=await page.evaluate(async()=>{
    const drafts=await import('../src/editor-drafts.js');const capture={id:'serialization-test',pageTitle:'Serialized draft',originalBlob:new Blob(['x'])};
    const state=text=>({screenshots:[],shapes:[],comments:{a:text},regionOptions:{},activeScreenshotId:null});
    await Promise.all(['first','second','third'].map(text=>drafts.saveEditorDraft(capture.id,{capture,state:state(text),generalComment:text,targetListId:'test',views:[]})));
    const latest=await drafts.getEditorDraft(capture.id);
    await Promise.all([drafts.saveEditorDraft(capture.id,{capture,state:state('fourth')}),drafts.saveEditorDraft(capture.id,{capture,state:state('fifth')}),drafts.deleteEditorDraft(capture.id)]);
    return{latest:latest.generalComment,removed:await drafts.getEditorDraft(capture.id),listed:(await drafts.listEditorDrafts()).some(draft=>draft.captureId===capture.id)};
  });
  assert.equal(draftChecks.latest,'third');assert.equal(draftChecks.removed,null);assert.equal(draftChecks.listed,false);
  for(const mode of ['sync','async','blocked']){
    const retry=await page.evaluate(async mode=>{
      const drafts=await import(`../src/editor-drafts.js?retry-${mode}`),original=indexedDB.open;let failed=false,lateClosed=false;
      indexedDB.open=function(name,...args){
        if(name==='annotator-editor-drafts'&&!failed){
          failed=true;
          if(mode==='sync')throw new DOMException('Fixture transient access failure','SecurityError');
          const request={error:new DOMException('Fixture async open failure','UnknownError'),result:{close:()=>{lateClosed=true;}}};
          setTimeout(()=>{if(mode==='blocked'){request.onblocked?.();setTimeout(()=>request.onsuccess?.(),10);}else request.onerror?.();},0);
          return request;
        }
        return original.call(this,name,...args);
      };
      let message='';try{await drafts.listEditorDrafts();}catch(error){message=error.message;}finally{indexedDB.open=original;}
      const records=await drafts.listEditorDrafts();await new Promise(resolve=>setTimeout(resolve,25));
      return{message,count:records.length,lateClosed};
    },mode);
    assert(retry.message);assert.equal(retry.count,1);if(mode==='blocked')assert(retry.lateClosed);
  }
  pass('Transient synchronous/asynchronous/blocked database-open errors retry in the same tab without poisoning the cached connection');
  await page.reload();await page.locator('#draftRecovery').waitFor({state:'visible'});assert.equal(await page.locator('#draftList .draft-row').count(),1);
  const traceRecovery=()=>{
    window.recoveryTrace=[];
    for(const [object,key,label]of[[chrome.tabs,'query','tabs.query'],[chrome.runtime,'getContexts','runtime.getContexts'],[chrome.tabs,'create','tabs.create'],[chrome.tabs,'update','tabs.update'],[chrome.windows,'update','windows.update']]){
      const original=object[key];object[key]=async function(...args){window.recoveryTrace.push({operation:label,phase:'start',args});try{const result=await original.apply(object,args);window.recoveryTrace.push({operation:label,phase:'done',result});return result;}catch(error){window.recoveryTrace.push({operation:label,phase:'error',message:error.message});throw error;}};
    }
  };
  await page.evaluate(traceRecovery);
  const opened=browser.waitForEvent('page');
  // Deliver both activations before the first browser lookup can finish.
  await page.getByRole('button',{name:new RegExp('Open draft:')}).evaluate(button=>{button.click();button.click();});
  const editor=await opened;await editor.waitForURL(`**/pages/editor.html?capture=${imported.result.captureId}`);
  editor.on('pageerror',error=>errors.push(error.message));await editor.locator('#canvasLoading').waitFor({state:'hidden'});
  assert.deepEqual(await editor.locator('#annotationCanvas').evaluate(el=>[el.width,el.height]),[400,300]);
  assert.equal(await editor.locator('#regionList .region-card').count(),4);
  assert.equal(await editor.locator('#regionList .move-kind').filter({hasText:'Move pair'}).count(),1);
  assert((await editor.locator('.grid-label-text').allTextContents()).includes('Monday'));
  assert.equal(await editor.locator('#regionList textarea').first().inputValue(),'Keep these four days visible.');
  const contentState=async target=>target.evaluate(async id=>{
    const draft=await(await import('../src/editor-drafts.js')).getEditorDraft(id),state=draft.state;
    const hash=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].join(',');
    return{shapes:state.shapes,comments:state.comments,options:state.regionOptions,active:state.activeScreenshotId,general:draft.generalComment,crop:draft.cropRect||null,
      screenshots:await Promise.all(state.screenshots.map(async shot=>({id:shot.id,width:shot.width,height:shot.height,name:shot.name||'',pageTitle:shot.pageTitle,url:shot.url,original:await hash(shot.originalBlob),base:await hash(shot.baseBlob)})))};
  },imported.result.captureId);
  const beforeRecoveryContent=await contentState(editor);
  await page.bringToFront();await page.getByRole('button',{name:new RegExp('Open draft:')}).click();
  await page.waitForFunction(()=>window.recoveryTrace.filter(entry=>entry.phase==='done'&&['tabs.create','windows.update'].includes(entry.operation)).length>=2);
  await writeFile(path.join(output,'recovery-diagnostics.json'),JSON.stringify({trace:await page.evaluate(()=>window.recoveryTrace),pages:browser.pages().map(candidate=>candidate.url())},null,2));
  assert.equal(browser.pages().filter(candidate=>new URL(candidate.url()).searchParams.get('capture')===imported.result.captureId).length,1,'Recovery should activate the existing editor instead of duplicating it');
  assert.equal(await page.evaluate(()=>window.recoveryTrace.filter(entry=>entry.operation==='tabs.create'&&entry.phase==='done').length),1,'Rapid activations must create only one editor');
  assert.deepEqual(await contentState(editor),beforeRecoveryContent,'Activating an existing recovery editor must not change its draft contents');
  await editor.close();
  const otherQueue=await browser.newPage();await otherQueue.goto(`${origin}/pages/queue.html?capture=${imported.result.captureId}`);await otherQueue.locator('#draftRecovery').waitFor({state:'visible'});await otherQueue.evaluate(traceRecovery);
  const beforeFinals=await page.evaluate(()=>window.recoveryTrace.filter(entry=>entry.phase==='done'&&['tabs.create','windows.update'].includes(entry.operation)).length);
  const sharedOpen=browser.waitForEvent('page');
  await Promise.all([page,otherQueue].map(queue=>queue.getByRole('button',{name:new RegExp('Open draft:')}).evaluate(button=>button.click())));
  const sharedEditor=await sharedOpen;await sharedEditor.waitForURL(`**/pages/editor.html?capture=${imported.result.captureId}`);await sharedEditor.locator('#canvasLoading').waitFor({state:'hidden'});
  let allFinished=false;
  for(let attempt=0;attempt<100;attempt++){
    const finals=await Promise.all([page,otherQueue].map(queue=>queue.evaluate(()=>window.recoveryTrace.filter(entry=>entry.phase==='done'&&['tabs.create','windows.update'].includes(entry.operation)).length)));
    if(finals[0]+finals[1]>=beforeFinals+2){allFinished=true;break;}await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert(allFinished,'Both recovery actions must finish before checking uniqueness');
  assert.equal(browser.pages().filter(candidate=>{const url=new URL(candidate.url());return url.pathname==='/pages/editor.html'&&url.searchParams.get('capture')===imported.result.captureId;}).length,1,'Concurrent queue pages must share one exact editor context');
  const crossTrace={first:await page.evaluate(()=>window.recoveryTrace),second:await otherQueue.evaluate(()=>window.recoveryTrace)};
  assert.equal(crossTrace.first.filter(entry=>entry.operation==='tabs.create'&&entry.phase==='done').length+crossTrace.second.filter(entry=>entry.operation==='tabs.create'&&entry.phase==='done').length,2,'Only one additional editor should be created across both queues');
  assert.deepEqual(await sharedEditor.locator('#annotationCanvas').evaluate(el=>[el.width,el.height]),[400,300]);assert.equal(await sharedEditor.locator('#regionList .region-card').count(),4);
  assert.deepEqual(await contentState(sharedEditor),beforeRecoveryContent,'Concurrent recovery opens must preserve all geometry, comments, options and image bytes');
  await writeFile(path.join(output,'recovery-concurrency-diagnostics.json'),JSON.stringify(crossTrace,null,2));await sharedEditor.close();await otherQueue.close();
  pass('Serialized drafts retain latest state; queued deletion wins; rapid/concurrent recovery opens one exact editor without changing draft/image contents');

  // All malformed input must be rejected before creating a list, capture or draft.
  const before=await page.evaluate(async()=>({lists:(await(await import('../src/db.js')).listSessions()).length,drafts:(await(await import('../src/editor-drafts.js')).listEditorDrafts()).length}));
  for(const mutate of [m=>{delete m.items[0].screenshots[0].base;},m=>{m.items[0].annotations[0].x=-200;},m=>{m.items[0].screenshots[0].url='javascript:alert(1)';}]){
    const bad=structuredClone(manifest);mutate(bad);const invalid=makeZip(files.map(([name,value])=>[name,name==='manifest.json'?Buffer.from(JSON.stringify(bad)):value]));
    const message=await page.evaluate(async bytes=>{try{await(await import('../src/import-archive.js')).importAnnotatorArchive(new Blob([new Uint8Array(bytes)]));return'';}catch(error){return error.message;}},[...invalid]);assert(message);
  }
  const after=await page.evaluate(async id=>({lists:(await(await import('../src/db.js')).listSessions()).length,drafts:(await(await import('../src/editor-drafts.js')).listEditorDrafts()).length,originalNotes:(await(await import('../src/db.js')).listNotes(id)).length}),fixture.listId);
  assert.equal(after.lists,before.lists);assert.equal(after.drafts,before.drafts);assert.equal(after.originalNotes,1);
  pass('Legacy cropped mismatches, out-of-image boxes and unsafe source URLs reject without mutating existing lists or drafts');

  for(const stage of ['main-settings','draft-storage']){
    const failure=await page.evaluate(async({bytes,stage})=>{
      const db=await import('../src/db.js'),drafts=await import('../src/editor-drafts.js');
      const snapshot=async()=>({lists:(await db.listSessions()).map(list=>list.id).sort(),drafts:(await drafts.listEditorDrafts()).map(draft=>draft.captureId).sort(),active:await db.getSetting('activeSessionId')});
      const before=await snapshot(),original=IDBObjectStore.prototype.put;let thrown=false;
      IDBObjectStore.prototype.put=function(value,...args){
        if(!thrown&&((stage==='draft-storage'&&this.transaction.db.name==='annotator-editor-drafts'&&this.name==='drafts')||(stage==='main-settings'&&this.transaction.db.name==='annotator'&&this.name==='settings'&&value.key==='activeSessionId'))){thrown=true;throw new DOMException('Fixture write failure','QuotaExceededError');}
        return original.call(this,value,...args);
      };
      let error='';try{await(await import('../src/import-archive.js')).importAnnotatorArchive(new Blob([new Uint8Array(bytes)]));}catch(problem){error=problem.message;}finally{IDBObjectStore.prototype.put=original;}
      return{before,after:await snapshot(),error,thrown};
    },{bytes:[...deflated],stage});
    assert(failure.thrown&&failure.error);assert.deepEqual(failure.after,failure.before,stage+' must roll back only its own changes');
  }
  pass('Main database and draft-storage write failures leave original lists, active preference and drafts unchanged');

  const newEditor=browser.waitForEvent('page');await page.locator('#archiveFile').setInputFiles({name:'reopen.zip',mimeType:'application/zip',buffer:zipBytes});const queueImportedEditor=await newEditor;await queueImportedEditor.waitForURL('**/pages/editor.html?capture=*');
  queueImportedEditor.on('pageerror',error=>errors.push(error.message));await queueImportedEditor.locator('#canvasLoading').waitFor({state:'hidden'});
  await page.waitForFunction(()=>!document.querySelector('#openArchiveButton').disabled);assert.equal(await page.locator('#draftList .draft-row').count(),2);
  await page.screenshot({path:path.join(output,'recoverable-drafts-and-import.png')});
  const editingCaptureId=new URL(queueImportedEditor.url()).searchParams.get('capture');
  const editingListId=await queueImportedEditor.evaluate(async id=>(await(await import('../src/editor-drafts.js')).getEditorDraft(id)).targetListId,editingCaptureId);
  await queueImportedEditor.locator('#regionList textarea').first().fill('Updated four-day layout.');
  await queueImportedEditor.getByRole('button',{name:'Remove',exact:true}).click();
  const canvas=queueImportedEditor.locator('#annotationCanvas'),box=await canvas.boundingBox();
  const point=(x,y)=>[box.x+x/400*box.width,box.y+y/300*box.height];
  await queueImportedEditor.mouse.move(...point(250,270));await queueImportedEditor.mouse.down();await queueImportedEditor.mouse.move(...point(350,290),{steps:3});await queueImportedEditor.mouse.up();
  await queueImportedEditor.getByRole('button',{name:'Add to List',exact:true}).click();await queueImportedEditor.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await queueImportedEditor.locator('#nextActionOverlay').waitFor();
  const edited=await queueImportedEditor.evaluate(async({listId,captureId})=>{
    const db=await import('../src/db.js'),drafts=await import('../src/editor-drafts.js'),[note]=await db.listNotes(listId),list=await db.getSession(listId);
    const archive=await(await import('../src/export.js')).buildListArchive(list,[note]);const reopened=await(await import('../src/import-archive.js')).parseAnnotatorArchive(archive.blob);
    return{shapeCount:note.annotations.length,commentCount:note.comments.length,text:note.comments[0].text,linkedText:note.comments[2].text,
      grid:note.comments[0].options.grid,move:note.comments[1].move,remainingDraft:await drafts.getEditorDraft(captureId),reopened:{itemCount:reopened.itemCount,shapeCount:reopened.state.shapes.length,text:reopened.state.comments['region-1']}};
  },{listId:editingListId,captureId:editingCaptureId});
  assert.equal(edited.shapeCount,7);assert.equal(edited.commentCount,6);assert.equal(edited.text,'Updated four-day layout.');assert.equal(edited.linkedText,edited.text);
  assert.equal(edited.grid.columnLabels[0],'Monday');assert(edited.move.source.screenshotId!==edited.move.destination.screenshotId);assert.equal(edited.remainingDraft,null);
  assert.deepEqual(edited.reopened,{itemCount:6,shapeCount:7,text:'Updated four-day layout.'});
  await queueImportedEditor.close();
  assert.deepEqual(errors,[]);pass('Open ZIP picker creates a separate editable copy and recovery entry without adding saved notes');
  pass('Real editor restores crop/cards/grid labels/Move, supports revisions/new items, saves and reopens the revised ZIP without loss');
  await browser.close();browser=await chromium.launchPersistentContext(profile,launchOptions);page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  await page.locator('#draftRecovery').waitFor({state:'visible'});assert.equal(await page.locator('#draftList .draft-row').count(),1);
  const persisted=await page.evaluate(async id=>{const draft=await(await import('../src/editor-drafts.js')).getEditorDraft(id);const bitmap=await createImageBitmap(draft.state.screenshots[0].baseBlob);const size=[bitmap.width,bitmap.height];bitmap.close();return{size,text:draft.state.comments['region-1'],shapes:draft.state.shapes.length};},imported.result.captureId);
  assert.deepEqual(persisted.size,[400,300]);assert.equal(persisted.text,'Keep these four days visible.');assert.equal(persisted.shapes,6);assert.deepEqual(errors,[]);
  pass('A full browser-process restart retains recovery summaries, image Blobs, comments and editable geometry');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,imported,draftChecks},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-archive-drafts-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
