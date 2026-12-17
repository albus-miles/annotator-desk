import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
const root=resolve('.'), output=resolve('output/playwright/box-resize');
await mkdir(output,{recursive:true});
const profile=await mkdtemp(join(tmpdir(),'annotator-resize-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:960},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`]});
browser.setDefaultTimeout(10000);
let page;
try {
  let [worker]=browser.serviceWorkers();if(!worker)worker=await browser.waitForEvent('serviceworker');
  const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${origin}/pages/queue.html`);
  const fixture=await page.evaluate(async()=>{
    const db=await import(chrome.runtime.getURL('src/db.js'));const list=await db.createSession('Linked cards');
    const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=650;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#e9f0fa';ctx.fillRect(0,0,1000,650);
    ctx.fillStyle='#20344e';ctx.font='24px sans-serif';ctx.fillText('Connection settings',40,50);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    await db.saveCapture({id:'linked-capture',sessionId:list.id,originalBlob:blob,pageTitle:'Settings',url:'https://example.com/settings',capturedAt:new Date().toISOString()});
    return {listId:list.id,bytes:Array.from(new Uint8Array(await blob.arrayBuffer()))};
  });
  await page.goto(`${origin}/pages/editor.html?capture=linked-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  const canvas=page.locator('#annotationCanvas');
  const button=name=>page.getByRole('button',{name,exact:true});
  const cards=page.locator('#regionList .region-card');
  async function draw(x,y,w=220,h=90){
    const b=await canvas.boundingBox();const d=await canvas.evaluate(el=>[el.width,el.height]);
    const pt=(a,c)=>[b.x+a/d[0]*b.width,b.y+c/d[1]*b.height];
    await page.mouse.move(...pt(x,y));await page.mouse.down();await page.mouse.move(...pt(x+w,y+h),{steps:2});await page.mouse.up();
  }
  async function addScreenshot(){
    await page.locator('#screenshotFiles').setInputFiles({name:'settings.png',mimeType:'image/png',buffer:Buffer.from(fixture.bytes)});
    await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
  }
  const sharedText='Keep the existing label when moving this.';
  await draw(100,100,200,100);
  await cards.first().locator('textarea').fill(sharedText);
  async function dragPoints(x1,y1,x2,y2){
    const b=await canvas.boundingBox();const d=await canvas.evaluate(el=>[el.width,el.height]);
    const pt=(x,y)=>[b.x+x/d[0]*b.width,b.y+y/d[1]*b.height];
    await page.mouse.move(...pt(x1,y1));await page.mouse.down();await page.mouse.move(...pt(x2,y2),{steps:2});await page.mouse.up();
  }
  async function hover(x,y){
    const b=await canvas.boundingBox();const d=await canvas.evaluate(el=>[el.width,el.height]);
    await page.mouse.move(b.x+x/d[0]*b.width,b.y+y/d[1]*b.height);
  }
  // Grab near the corner, not only its exact pixel; offset is preserved.
  await hover(305,205);assert.equal(await canvas.evaluate(el=>el.style.cursor),'nwse-resize');
  await dragPoints(305,205,405,265);
  assert.equal(await cards.count(),1,'Resizing must not draw another box');
  await button('Undo').click();await button('Redo').click();
  await button('Move').click();
  assert.equal(await canvas.getAttribute('data-move-step'),'destination');
  assert.equal(await cards.first().locator('textarea').inputValue(),sharedText);
  await button('Box').click();assert.equal(await cards.count(),1);
  await button('Move').click();await draw(600,350,250,100);
  assert.equal(await cards.count(),1,'Conversion adds a destination to the existing item');
  assert.equal(await cards.first().locator('.move-kind').textContent(),'Move pair');
  await button('Box').click();
  assert.equal(await cards.first().locator('.move-kind').textContent(),'Move pair','Completed pairs remain intact');
  await draw(100,400,200,80);
  await cards.nth(1).locator('textarea').fill('Ordinary box preserved on cancel.');
  await button('Move').click();await page.keyboard.press('Escape');
  assert.equal(await cards.count(),2);
  assert.equal(await cards.nth(1).locator('textarea').inputValue(),'Ordinary box preserved on cancel.');
  await button('Select').click();await button('Move').click();await draw(600,100,200,100);
  // Resize a pending Move source, then turn that lone source into an ordinary box.
  await dragPoints(800,150,850,150);
  await button('Box').click();assert.equal(await cards.count(),3);
  await cards.nth(2).locator('textarea').fill('Converted single source.');
  await button('Select').click();await page.mouse.click(...await canvas.evaluate(el=>{const r=el.getBoundingClientRect();return [r.x+725/el.width*r.width,r.y+400/el.height*r.height];}));
  await hover(850,400);assert.equal(await canvas.evaluate(el=>el.style.cursor),'ew-resize');
  await dragPoints(850,400,920,400);
  await page.mouse.click(...await canvas.evaluate(el=>{const r=el.getBoundingClientRect();return [r.x+220/el.width*r.width,r.y+180/el.height*r.height];}));
  await dragPoints(100,100,30,40);
  await button('Undo').click();await button('Redo').click();
  await page.screenshot({path:join(output,'resizable-boxes.png')});
  await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const note=await page.evaluate(async id=>{const db=await import(chrome.runtime.getURL('src/db.js'));const [n]=await db.listNotes(id);return {comments:n.comments,shapes:n.annotations};},fixture.listId);
  assert.equal(note.comments.length,3);
  assert.equal(note.comments[0].text,sharedText);
  const {source,destination}=note.comments[0].move;
  for(const [key,value] of Object.entries({x:30,y:40,width:370,height:220}))assert(Math.abs(source[key]-value)<2,`${key}: ${source[key]}`);
  assert(Math.abs(destination.width-320)<2);
  assert.equal(note.comments[1].type,'region');assert.equal(note.comments[2].type,'region');
  assert(Math.abs(note.shapes.find(s=>s.groupId===note.comments[2].groupId).width-250)<2);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({checks:['Box to Move reuses geometry and comment','lone Move source to Box','completed Move preserved','Escape keeps converted Box','corner and edge resizing with generous hit area','pending source resizing','resize Undo/Redo','saved dimensions'],output}));
} catch(error){console.error(error);if(page)await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();await rm(profile,{recursive:true,force:true});}
