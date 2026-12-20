import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve(import.meta.dirname,'..'), native=process.argv.includes('--desktop');
const output=path.join(root,native?'desktop-app/output/editor-stability':'output/playwright/editor-stability');
await mkdir(output,{recursive:true});
const temporaryRoot=path.resolve(tmpdir()),profile=await mkdtemp(path.join(temporaryRoot,'annotator-stability-'));
const browser=native ? await (await import('../desktop-app/tests/editor-harness.mjs')).launchEditorTest(profile,{viewport:{width:1440,height:960}}) : await (await import('playwright')).chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:960},
  args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
let page;const errors=[],samples=[];
try {
  let origin=browser.origin;
  if(!native){let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');origin=`chrome-extension://${new URL(worker.url()).host}`;}
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Editor stability');
    const image=async(id,width,height)=>{
      const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');
      ctx.fillStyle='#18232c';ctx.fillRect(0,0,width,height);ctx.fillStyle='#edf4fa';ctx.font='24px sans-serif';
      for(let y=60;y<height;y+=160)ctx.fillText(`Layout reference · ${y}`,30,y);
      return {id,width,height,originalBlob:await new Promise(resolve=>c.toBlob(resolve)),pageTitle:id,capturedAt:new Date().toISOString(),url:'https://example.com/layout'};
    };
    const shots=[await image('overview',1000,650),await image('mobile',360,2400)];
    await db.saveCapture({...shots[0],id:'stability',sessionId:list.id,initialScreenshots:shots});
  });
  await page.goto(`${origin}/pages/editor.html?capture=stability`);
  await page.locator('#canvasLoading').waitFor({state:'hidden'});
  // Classic scrollbars reproduce Windows' feedback between viewport sizing and
  // the measured canvas frame even when CI Chromium uses overlay scrollbars.
  await page.addStyleTag({content:'::-webkit-scrollbar{width:15px;height:15px}'});
  async function stable(label) {
    const frames=await page.evaluate(async()=>{
      const values=[];
      for(let i=0;i<12;i++){
        await new Promise(resolve=>setTimeout(resolve,60));
        if(i<4)continue;
        const stage=document.querySelector('#canvasStage'),c=document.querySelector('#annotationCanvas'),r=c.getBoundingClientRect();
        values.push([stage.clientWidth,stage.clientHeight,stage.scrollWidth,stage.scrollHeight,...['x','y','width','height'].map(k=>Math.round(r[k]*100)/100)]);
      }return values;
    });
    const distinct=[...new Set(frames.map(value=>JSON.stringify(value)))];samples.push({label,distinct});console.log(label,distinct.length);
    assert.equal(distinct.length,1,`Viewport oscillates: ${label}: ${distinct.join(' / ')}`);
    const aligned=await page.evaluate(()=>{const a=document.querySelector('#annotationCanvas').getBoundingClientRect(),b=document.querySelector('.annotation-overlay').getBoundingClientRect();return ['x','y','width','height'].every(key=>Math.abs(a[key]-b[key])<.1);});
    assert(aligned,`Vector overlay drift: ${label}`);
  }
  async function viewport(width){
    if(!native)return page.setViewportSize({width,height:960});
    const id=await page.evaluate(()=>window.desktop.currentWindowId());
    const size=await browser.evaluateMain(({BrowserWindow},value)=>{const win=BrowserWindow.fromId(value.id);win.setContentSize(value.width,960);return win.getContentSize();},{id,width});
    await page.waitForFunction(size=>innerWidth===size[0]&&innerHeight===size[1],size);
  }
  for(const width of [1440,1220,1024,1920]) {
    await viewport(width);
    for (const name of ['Undo','Redo','Box','Move','Outline','Blur']) assert.equal(await page.getByRole('button',{name,exact:true}).count(),1,`Missing accessible control: ${width}/${name}`);
    for(const mode of ['actual','fit','width','auto']) {
      await page.locator('#viewMode').selectOption(mode);await stable(`${width}/${mode}`);
    }
  }
  await viewport(1440);
  await page.getByRole('tab',{name:'Screenshot 2',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===360);
  await page.locator('#viewMode').selectOption('actual');await stable('mobile/actual');
  const stage=page.locator('#canvasStage');await stage.evaluate(el=>{el.scrollTop=1100;});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  await page.evaluate(()=>{window.rasterCopies=0;const draw=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(...args){if(this.canvas.id==='annotationCanvas')window.rasterCopies++;return draw.apply(this,args);};});
  const canvas=page.locator('#annotationCanvas');
  const rect=await canvas.boundingBox();
  await page.mouse.move(rect.x+30,rect.y+1350);await page.mouse.down();
  await page.mouse.move(rect.x+300,rect.y+1480,{steps:15});await page.mouse.up();
  const field=page.locator('#regionList textarea');await field.fill('Make this calmer and easier to use.');
  await field.evaluate(el=>el.setSelectionRange(5,12));
  await stable('mobile/after-drawing');
  assert.equal(await page.evaluate(()=>window.rasterCopies),0,'Unchanged screenshot was copied during vector drawing');
  assert(await field.evaluate(el=>document.activeElement===el));
  assert.deepEqual(await field.evaluate(el=>[el.selectionStart,el.selectionEnd]),[5,12]);
  // Scrolled screenshot strips must not reset merely because the tool changes.
  await page.evaluate(()=>{const tabs=document.querySelector('#screenshotTabs');tabs.style.maxWidth='120px';tabs.scrollLeft=tabs.scrollWidth;});
  const stripScroll=await page.locator('#screenshotTabs').evaluate(el=>el.scrollLeft);
  const firstTab=await page.locator('.screenshot-tab').first().elementHandle();
  await page.locator('[data-tool="move"]').click();
  assert(await firstTab.evaluate(el=>el.isConnected),'Tool changes replaced screenshot tabs');
  assert.equal(await page.locator('#screenshotTabs').evaluate(el=>el.scrollLeft),stripScroll);
  const quick=await page.locator('#moveQuickActions').boundingBox(),view=await page.locator('.view-controls').boundingBox();
  assert(quick.y>=view.y+view.height,'Move actions cover the viewing controls');
  // A selection-only tool change must preserve existing textarea nodes, open
  // disclosures, manual textarea sizing and the panel's scroll position.
  const fieldNode=await field.elementHandle();
  await page.locator('[data-tool="select"]').click();
  assert(await fieldNode.evaluate(el=>el.isConnected),'Selection change rebuilt the note card');
  const scroll=await page.evaluate(()=>{const stage=document.querySelector('#canvasStage');stage.scrollTop+=60;const expected=stage.scrollTop;document.querySelector('[data-tool="rectangle"]').click();return {expected,actual:stage.scrollTop};});
  assert.equal(scroll.actual,scroll.expected,'Tool change replayed a stale scroll position');
  await page.screenshot({path:path.join(output,'editor.png')});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:samples.length+3,output}));
} catch(error) { if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error; }
finally {
  await writeFile(path.join(output,'results.json'),JSON.stringify({samples,errors},null,2));
  await browser.close();
  if(!profile.startsWith(temporaryRoot+path.sep)||!path.basename(profile).startsWith('annotator-stability-'))throw new Error('Invalid profile');
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
