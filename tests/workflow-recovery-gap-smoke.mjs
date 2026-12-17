import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/workflow-recovery-gap');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-recovery-gap-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1100},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);let page;const errors=[],checks=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
 let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
 page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
 const listId=await page.evaluate(async()=>{
  const db=await import('../src/db.js'),list=await db.createSession('Recovery fixture');const shots=[];
  for(const [id,width,height]of[['recovery-a',1000,1800],['recovery-b',800,600]]){const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');ctx.fillStyle='#eef3ff';ctx.fillRect(0,0,width,height);shots.push({id,width,height,originalBlob:await new Promise(resolve=>c.toBlob(resolve)),pageTitle:id,url:'https://example.com/recovery',capturedAt:new Date().toISOString()});}
  await db.saveCapture({...shots[0],id:'recovery-capture',sessionId:list.id,initialScreenshots:shots});return list.id;
 });
 await page.goto(`${origin}/pages/editor.html?capture=recovery-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
 const button=name=>page.getByRole('button',{name,exact:true}),canvas=page.locator('#annotationCanvas');
 async function point(x,y){const r=await canvas.boundingBox(),size=await canvas.evaluate(el=>[el.width,el.height]);return[r.x+x/size[0]*r.width,r.y+y/size[1]*r.height];}
 async function drag(x,y,x2,y2,release=true){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:4});if(release)await page.mouse.up();}
 async function saved(){await page.waitForFunction(()=>document.querySelector('#draftStatus').textContent==='Draft saved');}
 await page.getByRole('textbox',{name:'Comment for the whole image',exact:true}).fill('General context before crop.');
 await drag(100,100,400,220);await page.locator('#regionList textarea').fill('Draft instruction survives.');
 await page.getByRole('button',{name:'Split box 1 into 4 columns',exact:true}).click();await page.locator('.grid-label-controls summary').click();await button('Days of week').click();
 await button('Crop').click();await drag(20,20,900,700);
 await page.evaluate(()=>{window.cropEncoding=false;window.delayCropOnce=true;window.originalCropToBlob=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(callback,...args){if(window.delayCropOnce){window.delayCropOnce=false;window.cropEncoding=true;setTimeout(()=>window.originalCropToBlob.call(this,callback,...args),1200);}else window.originalCropToBlob.call(this,callback,...args);};});
 await page.getByRole('textbox',{name:'Comment for the whole image',exact:true}).fill('General context survives.');
 await button('Apply crop').click();await page.waitForFunction(()=>window.cropEncoding);await page.keyboard.press('Control+z');await page.keyboard.press('Control+Enter');
 await page.waitForTimeout(400);
 const duringCrop=await page.evaluate(async()=>{const draft=await(await import('../src/editor-drafts.js')).getEditorDraft('recovery-capture'),bitmap=await createImageBitmap(draft.state.screenshots[0].baseBlob);const width=bitmap.width;bitmap.close();return{width,x:draft.state.shapes[0].x,text:draft.generalComment};});
 assert.equal(duringCrop.width,1000);assert(Math.abs(duringCrop.x-100)<1);assert.equal(duringCrop.text,'General context survives.');
 await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===880);
 await page.evaluate(()=>HTMLCanvasElement.prototype.toBlob=window.originalCropToBlob);
 pass('Delayed crop encoding cannot persist adjusted coordinates against the original image or accept competing Undo/Complete');
 await page.getByRole('tab',{name:'Screenshot 2',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
 await page.locator('#viewMode').selectOption('actual');await button('Zoom in').click();
 await button('Move').click();await drag(100,100,300,200);await saved();
 const draftBefore=await page.evaluate(async()=>{const draft=await(await import('../src/editor-drafts.js')).getEditorDraft('recovery-capture');return{general:draft.generalComment,state:{active:draft.state.activeScreenshotId,shapeCount:draft.state.shapes.length,move:draft.state.moveDraft,grid:draft.state.regionOptions['region-1'].grid},views:draft.views};});
 assert.equal(draftBefore.state.active,'recovery-b');assert.equal(draftBefore.state.shapeCount,1);assert(draftBefore.state.move);assert.equal(draftBefore.state.grid.columnLabels[0],'Monday');
 await page.evaluate(()=>sessionStorage.forceDraftReadFailure='1');
 await page.addInitScript(()=>{const real=indexedDB.open.bind(indexedDB);indexedDB.open=(name,...args)=>{if(name==='annotator-editor-drafts'&&sessionStorage.forceDraftReadFailure==='1')throw new Error('Fixture draft read failure');return real(name,...args);};});
 await page.reload();await page.locator('#retryDraftButton').waitFor({state:'visible'});assert(await page.locator('#editorApp').isHidden());
 await page.waitForTimeout(600);
 const probe=await browser.newPage();await probe.goto(`${origin}/pages/queue.html`);
 const protectedDraft=await probe.evaluate(async()=>{const draft=await(await import('../src/editor-drafts.js')).getEditorDraft('recovery-capture');return{active:draft.state.activeScreenshotId,comment:draft.state.comments['region-1'],move:draft.state.moveDraft};});
 assert.equal(protectedDraft.active,'recovery-b');assert.equal(protectedDraft.comment,'Draft instruction survives.');assert(protectedDraft.move);await probe.close();
 await page.evaluate(()=>sessionStorage.forceDraftReadFailure='0');await page.locator('#retryDraftButton').click();await page.locator('#canvasLoading').waitFor({state:'hidden'});
 assert.equal(await page.locator('#regionList textarea').inputValue(),'Draft instruction survives.');assert.equal(await page.getByRole('textbox',{name:'Comment for the whole image',exact:true}).inputValue(),'General context survives.');
 assert.equal(await page.getByRole('tab',{name:'Screenshot 2',exact:true}).getAttribute('aria-selected'),'true');assert.equal(await canvas.getAttribute('data-move-step'),'destination');assert.equal(await canvas.getAttribute('data-view-scale'),'1.25');
 pass('Recovery read failure cannot overwrite unread work; Retry restores crops, images, comments, labels, pending Move and selected screenshot/view');
 await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.copiedGap=text;}}));
 await button('Measure').click();await page.getByRole('combobox',{name:'Measurement type',exact:true}).selectOption('gap');
 await page.mouse.click(...await point(100,300));await page.mouse.move(...await point(500,400));await page.mouse.click(...await point(500,400));
 assert((await page.getByLabel('Measurement ratio',{exact:true}).textContent()).includes('400 × 100'));
 assert((await page.locator('#measureDetails').textContent()).includes('Horizontal 50%'));await button('Copy measurement').click();assert((await page.evaluate(()=>window.copiedGap)).includes('400 × 100'));
 await drag(500,400,400,400,false);await page.keyboard.press('Escape');await page.mouse.up();assert((await page.getByLabel('Measurement ratio',{exact:true}).textContent()).includes('400 × 100'));
 await button('Undo').click();assert.equal(await page.locator('.gap-measurement').count(),0);await button('Redo').click();assert.equal(await page.locator('.gap-measurement').count(),1);
 await page.screenshot({path:path.join(output,'gap-measurement-and-recovered-draft.png')});
 await button('Back to annotations').click();assert.equal(await canvas.getAttribute('data-move-step'),'destination');await drag(500,100,700,200);
 pass('Two-edge gap and percentage readout, copy, endpoint cancel and private Undo preserve the pending annotation');
 await saved();await page.close();page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
 await page.goto(`${origin}/pages/queue.html`);await page.locator('#draftRecovery').waitFor({state:'visible'});
 const reopened=browser.waitForEvent('page');await page.getByRole('button',{name:/^Open draft:/}).first().click();const queue=page;page=await reopened;await page.waitForURL('**/pages/editor.html?capture=recovery-capture');await page.locator('#canvasLoading').waitFor({state:'hidden'});
 assert.equal(await page.locator('#regionList .region-card').count(),2);assert.equal(await page.locator('.gap-measurement').count(),0);
 await page.getByRole('button',{name:'Add to List',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
 const result=await page.evaluate(async id=>{
  const db=await import('../src/db.js'),[note]=await db.listNotes(id),draft=await(await import('../src/editor-drafts.js')).getEditorDraft('recovery-capture');
  return{draft,shapes:note.annotations,comments:note.comments,general:note.generalComment,shotSizes:await Promise.all(note.screenshots.map(async shot=>{const bitmap=await createImageBitmap(shot.annotatedBlob);const size=[bitmap.width,bitmap.height];bitmap.close();return size;}))};
 },listId);
 assert.equal(result.draft,null);assert.equal(result.shapes.length,3);assert.deepEqual(result.shotSizes,[[880,680],[800,600]]);assert.equal(result.general,'General context survives.');assert.equal(result.comments[0].options.grid.columnLabels[3],'Thursday');assert.equal(result.comments[1].type,'move');assert.deepEqual(errors,[]);
 await queue.reload();await queue.waitForFunction(()=>document.querySelector('#draftRecovery').hidden);
 pass('Closed-tab recovery list reopens full editor and successful save removes only its draft; gap stays out of images/data');
 await writeFile(path.join(output,'results.json'),JSON.stringify({checks,draftBefore,result},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-recovery-gap-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
