import { chromium } from 'playwright';
import { mkdir,mkdtemp,cp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const root=path.resolve('.'),output=path.resolve('output/playwright/element-capture');await mkdir(output,{recursive:true});
const sandbox=await mkdtemp(path.join(tmpdir(),'annotator-element-')),extension=path.join(sandbox,'extension');await mkdir(extension);
for(const folder of ['src','pages','icons'])await cp(path.join(root,folder),path.join(extension,folder),{recursive:true});
const background=(await readFile(path.join(extension,'src/background.js'),'utf8'))
 .replace('chrome.contextMenus.onClicked.addListener((info, tab) => {','chrome.contextMenus.onClicked.addListener(globalThis.testMenuClick = (info, tab) => {')
 .replace('captureTab(tab,{elementView:true}).catch(error=>openCaptureError(error.message))','globalThis.testElementPromise=captureTab(tab,{elementView:true})');
await writeFile(path.join(extension,'src/background.js'),background+'\nglobalThis.testSelectElement=captureSelectedElement;\n');
const manifest=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));assert.equal(manifest.host_permissions,undefined);
manifest.host_permissions=['<all_urls>'];await writeFile(path.join(extension,'manifest.json'),JSON.stringify(manifest));
const server=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end(`<!doctype html><title>Element fixture</title><style>
html{background:rgb(238,243,255)}body{margin:0;height:2400px}#keep{position:absolute;left:50px;top:50px}#card{position:absolute;left:120px;top:200px;width:600px;height:240px;background:rgb(230,221,204)}#chosen{position:absolute;left:40px;top:60px;width:240px;height:80px;padding:0;margin:0;border:0;border-radius:0;background:rgb(40,100,180)}#child{position:absolute;left:20px;top:20px;width:100px;height:20px;color:white}</style><input id="keep" value="Unsaved input"><section id="card"><button id="chosen" aria-label="Continue"><span id="child">Nested label</span></button></section><script>window.identity=Math.random();window.clicks=0;window.downs=0;document.addEventListener('click',()=>window.clicks++,true);document.getElementById('chosen').addEventListener('pointerdown',()=>window.downs++);</script>`);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const site=`http://127.0.0.1:${server.address().port}`;
let browser,source;const errors=[],checks=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
 browser=await chromium.launchPersistentContext(path.join(sandbox,'profile'),{channel:'chromium',headless:true,viewport:{width:1440,height:960},deviceScaleFactor:2,args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
 browser.setDefaultTimeout(15000);browser.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
 let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
 await worker.evaluate(async()=>{for(let i=0;i<40;i++){if((await chrome.tabs.query({})).some(tab=>tab.url?.includes('welcome.html')))return;await new Promise(resolve=>setTimeout(resolve,50));}});
 source=await browser.newPage();await source.goto(site);await source.bringToFront();await source.locator('#keep').fill('Keep my pending input');
 await source.evaluate(()=>{const input=document.querySelector('#keep');input.focus();input.setSelectionRange(2,5);window.clicks=0;window.downs=0;});
 const identity=await source.evaluate(()=>window.identity),tab=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url?.startsWith(url)),site);
 const chosenBefore=await source.locator('#chosen').evaluate(el=>el.outerHTML);
 const picker=()=>source.locator('[data-annotator-element-picker]');const action=name=>picker().locator(`[data-picker-action="${name}"]`);
 async function startMenu(){await source.bringToFront();await worker.evaluate(tab=>{globalThis.testMenuClick({menuItemId:'capture-page-element'},tab);},tab);await picker().waitFor();}
 await worker.evaluate(()=>chrome.contextMenus.update('capture-page-element',{enabled:true}));await startMenu();
 await source.mouse.move(370,310);await source.mouse.click(370,310);
 assert((await picker().locator('[data-picker-status]').textContent()).includes('button'));
 await action('parent').click();assert((await picker().locator('[data-picker-status]').textContent()).includes('section'));
 await action('child').click();assert((await picker().locator('[data-picker-status]').textContent()).includes('button'));
 await action('capture').evaluate(button=>button.click());assert.equal(await picker().count(),1);await source.evaluate(()=>window.clicks=0);
 const opened=browser.waitForEvent('page');await action('capture').click();await worker.evaluate(()=>globalThis.testElementPromise);
 const editor=await opened;await editor.waitForURL('**/pages/editor.html?capture=*');await editor.locator('#canvasLoading').waitFor({state:'hidden'});
 const captureId=new URL(editor.url()).searchParams.get('capture');
 const capture=await editor.evaluate(async id=>{const db=await import('../src/db.js'),capture=await db.getCapture(id),bitmap=await createImageBitmap(capture.originalBlob),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();const sx=c.width/capture.viewport.width,sy=c.height/capture.viewport.height;return{selection:capture.initialSelection,context:capture.initialSelectionContext,viewport:capture.viewport,dpr:capture.devicePixelRatio,size:[c.width,c.height],edge:[...ctx.getImageData(Math.round(161*sx),Math.round(270*sy),1,1).data].slice(0,3),controls:[...ctx.getImageData(Math.round(20*sx),c.height-Math.round(20*sy),1,1).data].slice(0,3)};},captureId);
 const sx=capture.size[0]/capture.viewport.width,sy=capture.size[1]/capture.viewport.height;
 assert.deepEqual(capture.selection,{x:160*sx,y:260*sy,width:240*sx,height:80*sy});assert.equal(capture.dpr,2);assert(capture.size[0]>240&&capture.size[1]>80);assert.equal(capture.context.tag,'button');assert.equal(capture.context.label,'Continue');
 assert.deepEqual(capture.edge,[40,100,180]);assert.deepEqual(capture.controls,[238,243,255]);
 assert.equal(await picker().count(),0);assert.equal(await source.locator('#chosen').evaluate(el=>el.outerHTML),chosenBefore);assert.equal(await source.locator('#keep').inputValue(),'Keep my pending input');assert.equal(await source.evaluate(()=>window.identity),identity);assert.deepEqual(await source.evaluate(()=>[window.clicks,window.downs]),[0,0]);
 assert.deepEqual(await source.locator('#keep').evaluate(el=>[el.selectionStart,el.selectionEnd]),[2,5]);assert.equal(await source.evaluate(()=>scrollY),0);
 pass('Trusted action capture, synthetic click rejection, Parent/Child, exact native PNG geometry with DPR 2 metadata and selector-free pixels');
 // Root integration must seed an empty normal region rather than invent a change request.
 await editor.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===1);
 assert.equal(await editor.locator('#regionList textarea').inputValue(),'');
 await source.bringToFront();await startMenu();await action('cancel').click();await worker.evaluate(()=>globalThis.testElementPromise);assert.equal(await picker().count(),0);assert.equal(browser.pages().filter(page=>page.url().includes('/pages/editor.html?capture=')).length,1);
 await source.mouse.click(370,310);assert.deepEqual(await source.evaluate(()=>[window.clicks,window.downs]),[1,1]);await source.evaluate(()=>{window.clicks=0;window.downs=0;});
 pass('Editor receives an ordinary empty annotation and explicit Cancel removes the selector without a capture');
 await startMenu();const other=await browser.newPage();await other.goto('about:blank');await other.bringToFront();await worker.evaluate(()=>globalThis.testElementPromise);assert.equal(await picker().count(),0);await other.close();
 pass('Tab switching cancels safely and releases the capture lock');
 await startMenu();await source.mouse.click(370,310);await action('capture').click();await worker.evaluate(()=>globalThis.testElementPromise);
 await editor.getByRole('tab',{name:'Screenshot 2',exact:true}).waitFor();await editor.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===2);
 assert.equal(await editor.locator('#regionList textarea').nth(1).inputValue(),'');
 await editor.waitForFunction(()=>document.querySelector('#draftStatus')?.textContent==='Draft saved');await editor.reload();await editor.locator('#canvasLoading').waitFor({state:'hidden'});assert.equal(await editor.locator('#regionList .region-card').count(),2);
 pass('Existing-editor append preserves exact selection metadata and reload does not duplicate seeded boxes');
 await source.bringToFront();
  await source.waitForTimeout(1100); // Native captureVisibleTab allows two calls per second.
 await worker.evaluate(tab=>{globalThis.realCapture=chrome.tabs.captureVisibleTab;chrome.tabs.captureVisibleTab=async()=>{await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>scrollBy(0,50)});return globalThis.realCapture(tab.windowId,{format:'png'});};globalThis.changedPageCapture=globalThis.testSelectElement(tab).then(()=>null,error=>error.message);},tab);
 await picker().waitFor();await source.mouse.click(370,310);await action('capture').click();const changed=await worker.evaluate(()=>globalThis.changedPageCapture);assert.match(changed,/page changed/i);await worker.evaluate(()=>{chrome.tabs.captureVisibleTab=globalThis.realCapture;delete globalThis.realCapture;});assert.equal(await picker().count(),0);
 pass('Capture-time scroll changes reject stale geometry and clean all selector state');
 await source.bringToFront();
 await worker.evaluate(tab=>{globalThis.realCapture=chrome.tabs.captureVisibleTab;chrome.tabs.captureVisibleTab=async()=>{throw new Error('Fixture pixel failure');};globalThis.failedPixels=globalThis.testSelectElement(tab).then(()=>null,error=>error.message);},tab);
 await picker().waitFor();let chosen=await source.locator('#chosen').boundingBox();await source.mouse.click(chosen.x+chosen.width-20,chosen.y+chosen.height-20);await action('capture').click();assert.match(await worker.evaluate(()=>globalThis.failedPixels),/Fixture pixel failure/);
 await worker.evaluate(()=>{chrome.tabs.captureVisibleTab=globalThis.realCapture;delete globalThis.realCapture;});assert.equal(await picker().count(),0);assert.equal(await source.locator('#keep').inputValue(),'Keep my pending input');assert.equal(await source.evaluate(()=>window.identity),identity);
 pass('Pixel-capture failures remove selector state while preserving the source page and pending form value');
 // A pending Move cannot consume the incoming exact region; normal routing must
 // open a separate editor and leave the previous instruction/destination intact.
 await editor.bringToFront();await editor.getByRole('button',{name:'Select',exact:true}).click();await editor.getByRole('button',{name:'Move',exact:true}).click();
 const box=await editor.locator('#annotationCanvas').boundingBox(),size=await editor.locator('#annotationCanvas').evaluate(el=>[el.width,el.height]);
 const pt=(x,y)=>[box.x+x/size[0]*box.width,box.y+y/size[1]*box.height];
 await editor.mouse.move(...pt(100,100));await editor.mouse.down();await editor.mouse.move(...pt(300,180),{steps:3});await editor.mouse.up();assert.equal(await editor.locator('#annotationCanvas').getAttribute('data-move-step'),'destination');
 await source.waitForTimeout(1100);await startMenu();chosen=await source.locator('#chosen').boundingBox();await source.mouse.click(chosen.x+chosen.width-20,chosen.y+chosen.height-20);
 const fallbackCreated=browser.waitForEvent('page');await action('capture').click();await worker.evaluate(()=>globalThis.testElementPromise);const fallback=await fallbackCreated;await fallback.waitForURL('**/pages/editor.html?capture=*');await fallback.locator('#canvasLoading').waitFor({state:'hidden'});
 assert.equal(await fallback.locator('#regionList .region-card').count(),1);assert.equal(await editor.locator('#regionList .region-card').count(),2);assert.equal(await editor.locator('#annotationCanvas').getAttribute('data-move-step'),'destination');
 pass('Pending Move routes exact-element capture into a separate editor without modifying the old source or unfinished destination');
 await source.bringToFront();await source.waitForTimeout(1100);await source.evaluate(()=>scrollTo(0,300));
 await worker.evaluate(tab=>{globalThis.partialCapture=globalThis.testSelectElement(tab).then(result=>({selection:result.metadata.initialSelection,viewport:result.metadata.viewport}));},tab);
 await picker().waitFor();await source.mouse.click(370,20);await action('capture').click();const partial=await worker.evaluate(()=>globalThis.partialCapture);
 assert.deepEqual(partial.selection,{x:160*sx,y:0,width:240*sx,height:40*sy});assert.equal(await picker().count(),0);
 pass('Viewport-edge elements produce bounded visible-region geometry rather than nonexistent offscreen pixels');
 await worker.evaluate(async tab=>{
  await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{globalThis.testOriginalTimeout=setTimeout;globalThis.setTimeout=(fn,ms,...rest)=>globalThis.testOriginalTimeout(fn,ms===120000?150:ms,...rest);}});
  try{const result=await globalThis.testSelectElement(tab);if(result!==null)throw new Error('Timeout should cancel');}
  finally{await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{globalThis.setTimeout=globalThis.testOriginalTimeout;delete globalThis.testOriginalTimeout;}});}
 },tab);
 assert.equal(await picker().count(),0);assert.deepEqual(await source.evaluate(()=>[window.clicks,window.downs]),[0,0]);
 pass('Idle timeout cleans the shield/listeners without creating captures or triggering the page');
 await source.screenshot({path:path.join(output,'source-after-element-capture.png')});assert.deepEqual(errors,[]);
 await writeFile(path.join(output,'results.json'),JSON.stringify({checks,capture},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(source)await source.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser?.close();await new Promise(resolve=>server.close(resolve));if(!sandbox.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(sandbox).startsWith('annotator-element-'))throw new Error('Unexpected test directory');await rm(sandbox,{recursive:true,force:true});}
