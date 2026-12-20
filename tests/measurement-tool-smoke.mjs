import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/measurement-tool');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-measure-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1100},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);let page;const errors=[],checks=[];
const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  const listId=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Personal measure');const c=document.createElement('canvas');c.width=1000;c.height=700;
    const ctx=c.getContext('2d');ctx.fillStyle='#eef3ff';ctx.fillRect(0,0,1000,700);const blob=await new Promise(resolve=>c.toBlob(resolve));
    const shots=['a','b'].map(id=>({id,originalBlob:blob,pageTitle:id,url:'https://example.com/measure',capturedAt:new Date().toISOString()}));
    await db.saveCapture({...shots[0],id:'measure-capture',sessionId:list.id,initialScreenshots:shots});return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=measure-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.measureCopied=text;}}));
  const button=name=>page.getByRole('button',{name,exact:true}),canvas=page.locator('#annotationCanvas'),ratio=page.getByLabel('Measurement ratio',{exact:true});
  async function point(x,y){const r=await canvas.boundingBox();return[r.x+x/1000*r.width,r.y+y/700*r.height];}
  async function drag(x,y,x2,y2,release=true){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:4});if(release)await page.mouse.up();}
  const rect=()=>page.locator('.measurement-outline > rect').first().evaluate(el=>({x:+el.getAttribute('x'),y:+el.getAttribute('y'),width:+el.getAttribute('width'),height:+el.getAttribute('height')}));
  await drag(50,50,230,150);await page.locator('#regionList textarea').fill('Keep my real annotation.');
  assert.equal(await page.locator('.box-ratio-label').count(),0);assert.equal(await page.locator('.box-measurement').count(),0);
  await button('Measure').click();assert(await page.locator('#measurementPanel').isVisible());assert(!(await button('Add to List').isVisible()));
  await drag(100,100,420,280,false);assert((await ratio.textContent()).includes('16:9'));await page.mouse.up();
  assert.equal(await page.locator('#regionList .region-card').count(),1);
  await button('Copy measurement').click();assert.equal(await page.evaluate(()=>window.measureCopied),'16:9 — 320 × 180 px');
  const preset=page.getByRole('combobox',{name:'Measurement ratio preset',exact:true});await preset.selectOption('4:3');
  assert((await ratio.textContent()).includes('Ratio 4:3'));let r=await rect();assert(Math.abs(r.width/r.height-4/3)<1e-8);
  await drag(r.x+r.width,r.y+r.height,r.x+r.width+60,r.y+r.height+30);r=await rect();assert(Math.abs(r.width/r.height-4/3)<1e-8);
  await preset.selectOption('free');await page.getByRole('spinbutton',{name:'Measurement width',exact:true}).fill('180');await page.getByRole('spinbutton',{name:'Measurement width',exact:true}).press('Tab');
  await page.getByRole('spinbutton',{name:'Measurement height',exact:true}).fill('320');await page.getByRole('spinbutton',{name:'Measurement height',exact:true}).press('Tab');assert((await ratio.textContent()).includes('9:16'));
  await page.locator('#viewMode').selectOption('actual');await button('Zoom in').click();assert((await ratio.textContent()).includes('9:16'));
  r=await rect();await drag(r.x+30,r.y+70,r.x+60,r.y+100);let moved=await rect();assert(Math.abs(moved.x-r.x-30)<2&&Math.abs(moved.y-r.y-30)<2);
  await button('Undo').click();await page.waitForFunction(x=>Math.abs(+document.querySelector('.measurement-outline > rect').getAttribute('x')-x)<2,r.x);
  await button('Redo').click();await button('Clear measurement').click();assert.equal(await page.locator('.measurement-outline').count(),0);
  await button('Undo').click();assert((await ratio.textContent()).includes('9:16'));
  pass('Separate personal tool, live ratios, copy, fixed presets, free dimensions, move/resize, zoom and isolated Undo/Redo');
  await page.getByRole('tab',{name:'Screenshot 2',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
  assert.equal(await page.locator('.measurement-outline').count(),0);await preset.selectOption('16:9');assert((await ratio.textContent()).includes('16:9'));
  await button('Clear measurement').click();await drag(50,50,370,260);assert((await ratio.textContent()).includes('Ratio 16:9'));
  await page.getByRole('tab',{name:'Screenshot 1',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);assert((await ratio.textContent()).includes('9:16'));
  r=await rect();await drag(r.x+r.width,r.y+r.height,r.x+r.width+60,r.y+r.height+10,false);await page.keyboard.press('Escape');await page.mouse.up();
  assert(Math.abs((await rect()).width-r.width)<.001);assert((await ratio.textContent()).includes('9:16'));
  await page.screenshot({path:path.join(output,'personal-measure-tool.png')});
  await button('Back to annotations').click();assert(await page.locator('#measurementPanel').isHidden());assert.equal(await page.locator('.measurement-outline').count(),0);
  assert.equal(await page.locator('#regionList textarea').inputValue(),'Keep my real annotation.');
  // Annotation history was not polluted by measurements: one undo removes its only box.
  await button('Undo').click();await page.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===0);
  await button('Redo').click();await page.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===1);
  pass('Per-screenshot measurement state and untouched normal Box behavior, text and annotation history');
  // An unfinished Move source must survive a trip through Measure.
  await button('Select').click();await button('Move').click();await drag(300,100,450,200);
  await button('Measure').click();await preset.selectOption('1:1');await button('Back to annotations').click();
  assert.equal(await canvas.getAttribute('data-move-step'),'destination');await drag(600,350,800,450);
  assert.equal(await page.locator('#regionList .region-card').count(),2);
  await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const saved=await page.evaluate(async id=>{
    const db=await import('../src/db.js'),[note]=await db.listNotes(id),bitmap=await createImageBitmap(note.screenshots[0].annotatedBlob),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
    const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();const exporter=await import('../src/export.js'),list=await db.getSession(id),archive=await exporter.buildListArchive(list,[note]);
    return{shapes:note.annotations,comments:note.comments,size:[c.width,c.height],pixel:[...ctx.getImageData(250,250,1,1).data].slice(0,3),summary:exporter.reviewSummary(list,[note],'measure.zip'),zipSize:archive.blob.size};
  },listId);
  assert.equal(saved.shapes.length,3);assert.equal(saved.comments.length,2);assert.equal(saved.comments[0].text,'Keep my real annotation.');
  assert.deepEqual(saved.size,[1000,700]);assert.deepEqual(saved.pixel,[238,243,255]);assert(!/9:16|1:1|measurement/i.test(saved.summary));assert(saved.zipSize>0);assert.deepEqual(errors,[]);
  pass('Pending Move preservation and zero measurement shapes, comments, overlay pixels or extra instructions in saved/ZIP output');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,saved},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-measure-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
