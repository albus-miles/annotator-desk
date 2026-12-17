import {chromium} from 'playwright';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/story-quick');await mkdir(output,{recursive:true});const profile=await mkdtemp(path.join(tmpdir(),'annotator-story-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1100},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});browser.setDefaultTimeout(15000);
let page;const checks=[],errors=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
 let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
 page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
 const listId=await page.evaluate(async()=>{const db=await import('../src/db.js'),list=await db.createSession('Screen flow quick changes'),shots=[];
  for(const[id,color]of[['flow-a','#eef3ff'],['flow-b','#c5f0d0']]){const c=document.createElement('canvas');c.width=1000;c.height=700;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,1000,700);shots.push({id,width:1000,height:700,originalBlob:await new Promise(resolve=>c.toBlob(resolve)),pageTitle:id==='flow-a'?'Original page':'Settings captured title',...(id==='flow-b'?{name:'Settings menu'}:{}),url:'https://example.com/flow',capturedAt:new Date().toISOString()});}
  await db.saveCapture({...shots[0],id:'story-capture',sessionId:list.id,initialScreenshots:shots});return list.id;});
 await page.goto(`${origin}/pages/editor.html?capture=story-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
 const button=name=>page.getByRole('button',{name,exact:true}),canvas=page.locator('#annotationCanvas');
 async function point(x,y){const r=await canvas.boundingBox();return[r.x+x/1000*r.width,r.y+y/700*r.height];}
 async function draw(x,y,x2,y2){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:3});await page.mouse.up();}
 await draw(50,50,250,150);await page.locator('#regionList textarea').fill('Keep my original words.');
 await page.locator('.quick-instructions summary').click();await page.getByRole('button',{name:'Larger text for box 1',exact:true}).click();
 assert((await page.locator('#regionList textarea').inputValue()).startsWith('Keep my original words.\nIncrease'));
 assert(await page.getByRole('button',{name:'One line for box 1',exact:true}).isVisible());
 await page.getByRole('button',{name:'Larger text for box 1',exact:true}).click();
 await button('Undo').click();await page.waitForFunction(()=>document.querySelector('#regionList textarea').value==='Keep my original words.');await button('Redo').click();
 await page.waitForFunction(()=>document.querySelector('#regionList textarea').value.includes('Increase the text size'));
 if(!(await page.locator('.quick-instructions').evaluate(el=>el.open)))await page.locator('.quick-instructions summary').click();
 await page.getByRole('button',{name:'One line for box 1',exact:true}).click();assert((await page.locator('#regionList textarea').inputValue()).includes('Keep the marked contents on one line.'));
 pass('Quick buttons append rather than replace, deduplicate, retain controls and support one-step Undo/Redo');
 await page.locator('#moreTools summary').click();await button('Screen flow').click();await draw(100,300,260,370);
 assert.equal(await page.locator('#regionList .region-card').count(),2);assert.equal(await page.locator('#regionList textarea').last().inputValue(),'');
 await button('Add to List').click();assert(!(await page.getByRole('dialog').isVisible()));
 await page.getByRole('combobox',{name:'Destination screen for box 2',exact:true}).selectOption('flow-b');
 assert(await button('Show destination').isVisible());await page.screenshot({path:path.join(output,'screen-flow-and-quick-instructions.png')});
 await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
 const result=await page.evaluate(async id=>{const db=await import('../src/db.js'),[note]=await db.listNotes(id),list=await db.getSession(id),exporter=await import('../src/export.js'),archive=await exporter.buildListArchive(list,[note]);
  const bytes=new Uint8Array(await archive.blob.arrayBuffer()),view=new DataView(bytes.buffer);let offset=0,manifest,screen;
  while(offset+30<bytes.length&&view.getUint32(offset,true)===0x04034b50){const length=view.getUint32(offset+18,true),nameLength=view.getUint16(offset+26,true),extra=view.getUint16(offset+28,true),start=offset+30,data=start+nameLength+extra,name=new TextDecoder().decode(bytes.slice(start,start+nameLength));if(name==='manifest.json')manifest=JSON.parse(new TextDecoder().decode(bytes.slice(data,data+length)));if(name==='screenshots/item-02-screen.png')screen=bytes.slice(data,data+length);offset=data+length;}
  const bitmap=await createImageBitmap(new Blob([screen],{type:'image/png'})),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
  const parsed=await(await import('../src/import-archive.js')).parseAnnotatorArchive(archive.blob);
  return{comments:note.comments,review:note.review,manifest,summary:exporter.reviewSummary(list,[note],'flow.zip'),targetPixel:[...ctx.getImageData(20,20,1,1).data].slice(0,3),imported:{target:parsed.state.regionOptions['region-2'].destinationScreenshotId,id:parsed.state.screenshots[1].id,name:parsed.state.screenshots[1].name,title:parsed.state.screenshots[1].pageTitle}};
 },listId);
 assert.equal(result.comments[1].type,'navigate');assert.equal(result.comments[1].text,'');assert.equal(result.comments[1].options.destinationScreenshotId,'flow-b');
 assert(result.summary.includes('Click the marked control to open Screenshot 2 — Settings menu.'));assert(result.summary.includes('click target:'));assert(result.summary.includes('destination screen:'));
 assert.deepEqual(result.targetPixel,[197,240,208]);assert.equal(result.manifest.items[0].screenFlows[0].destinationScreenshotId,'flow-b');
 assert.equal(result.imported.target,result.imported.id);assert.equal(result.imported.name,'Settings menu');assert.equal(result.imported.title,'Settings captured title');assert.equal(result.review,null);
 assert.deepEqual(errors,[]);pass('No-text screen links validate destination, export source/full target references, named instructions and remap safely on ZIP reopen');
 await writeFile(path.join(output,'results.json'),JSON.stringify({checks,result},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-story-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
