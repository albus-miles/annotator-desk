import { chromium } from "playwright";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root = resolve('.');
const output = resolve('output/playwright/intent-tools');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'annotator-intents-'));
const browser = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 960 },
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
});
browser.setDefaultTimeout(10000);
const errors = [];
let activePage;
try {
  let [worker] = browser.serviceWorkers();
  if (!worker) worker = await browser.waitForEvent('serviceworker');
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await browser.newPage();
  activePage = page;
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  const fixture = await page.evaluate(async () => {
    const db = await import(chrome.runtime.getURL('src/db.js'));
    const list = await db.createSession('General');
    const canvas = document.createElement('canvas'); canvas.width=1000; canvas.height=650;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle='#edf2fa'; ctx.fillRect(0,0,1000,650);
    ctx.fillStyle='#25354d'; ctx.font='24px sans-serif'; ctx.fillText('Article layout',40,50);
    for(let i=0;i<4;i++){ ctx.fillStyle='#ccd8ec';ctx.fillRect(40+i*235,90,215,100); }
    ctx.fillStyle='#ffffff';ctx.fillRect(40,220,920,390);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    await db.saveCapture({ id:'intent-capture',sessionId:list.id,originalBlob:blob,pageTitle:'Articles',url:'https://example.com/articles',capturedAt:new Date().toISOString() });
    return { listId:list.id, image:Array.from(new Uint8Array(await blob.arrayBuffer())) };
  });
  await page.goto(`${origin}/pages/editor.html?capture=intent-capture`);
  await page.locator('#canvasLoading').waitFor({state:'hidden'});
  console.log('Editor initialized');
  const canvas=page.locator('#annotationCanvas');
  async function drag(x1,y1,x2,y2){
    const b=await canvas.boundingBox(); const d=await canvas.evaluate(el=>({w:el.width,h:el.height}));
    const point=(x,y)=>[b.x+x/d.w*b.width,b.y+y/d.h*b.height];
    await page.mouse.move(...point(x1,y1));await page.mouse.down();await page.mouse.move(...point(x2,y2),{steps:5});await page.mouse.up();
  }
  async function tool(name){
    if(['Add','Replace','Behavior','Keep unchanged'].includes(name)) await page.locator('#moreTools summary').click();
    await page.getByRole('button',{name,exact:true}).click();
  }
  const cards=()=>page.locator('#regionList .region-card');
  const cardForBox=n=>page.locator(`#regionList .region-card:is([data-group-id="region-${n}"], :has([data-target-group="region-${n}"]))`);
  const shot=n=>page.getByRole('tab',{name:`Screenshot ${n}`,exact:true}).click();
  async function addShot(){
    await page.locator('#screenshotFiles').setInputFiles({name:'another.png',mimeType:'image/png',buffer:Buffer.from(fixture.image)});
    await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
  }
  const baseline=await canvas.boundingBox();
  await tool('Move');await drag(40,90,255,190);
  assert.deepEqual(await canvas.boundingBox(),baseline,'Move controls must not shift the image');
  await page.locator('#moveSizing').selectOption('fit');
  await page.locator('#movePlacement').selectOption('right');
  await drag(500,250,850,310);
  await cards().first().getByRole('button',{name:'Apply elsewhere'}).click();
  await drag(280,90,495,190);
  await addShot();
  await drag(400,320,850,400);
  assert.equal(await cards().count(),1);
  console.log('Cross screenshot repeat complete');
  await cards().first().locator('textarea').fill('Keep the card labels.');
  assert.equal(await cardForBox(2).locator('textarea').inputValue(),'Keep the card labels.');
  await cardForBox(2).getByLabel('Placement',{exact:true}).selectOption('below');
  assert.equal(await cards().first().getByLabel('Placement',{exact:true}).inputValue(),'below');
  await cardForBox(2).getByLabel('Size',{exact:true}).selectOption('default');
  await tool('Move');await drag(40,90,255,190);await tool('Half height');
  await tool('Add');await drag(50,250,250,350);
  await tool('Add to List');assert.equal(await page.locator('#addDialog').isVisible(),false);
  await cardForBox(4).locator('textarea').fill('an image upload field');
  await cardForBox(4).getByRole('button',{name:'Apply elsewhere'}).click();
  await shot(1);await drag(600,420,900,500);
  assert.equal(await cardForBox(5).locator('textarea').inputValue(),'an image upload field');
  await tool('Replace');await drag(50,420,250,500);
  await cardForBox(6).locator('textarea').fill('an SEO tab');
  await tool('Behavior');await drag(270,420,480,500);
  await cardForBox(7).getByLabel('Behavior',{exact:true}).selectOption('show');
  await tool('Add to List');assert.equal(await page.locator('#addDialog').isVisible(),false);
  await cardForBox(7).getByLabel('Condition').fill('an image is added to the upload field');
  await cardForBox(7).getByLabel('Condition').press('Tab');
  await tool('Keep unchanged');await drag(30,20,960,75);
  await tool('Remove');await drag(40,550,250,590);
  await cards().last().getByRole('button',{name:'Apply elsewhere'}).click();
  await shot(2);await drag(400,550,600,600);
  const beforeRemoval=await cards().count();
  console.log('All intent tools exercised');
  await page.getByRole('tab',{name:'Screenshot 1',exact:true}).hover();
  assert.equal(await page.getByRole('button',{name:'Remove Screenshot 1',exact:true}).evaluate(el=>getComputedStyle(el).opacity),'1');
  await page.screenshot({path:join(output,'tools-and-trash.png')});
  await page.getByRole('button',{name:'Remove Screenshot 1',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===1);
  assert((await cards().count())<beforeRemoval,'Removing source screenshot removes dependent pairs');
  await tool('Undo');await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===2);
  assert.equal(await cards().count(),beforeRemoval);
  // Remove all screenshots, restore, and verify an empty editor still accepts imports.
  await page.getByRole('button',{name:'Remove Screenshot 2',exact:true}).click({force:true});
  await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===1 && !document.querySelector('#editorApp').inert);
  await page.getByRole('button',{name:'Remove Screenshot 1',exact:true}).click({force:true});
  await page.locator('#emptyScreenshots').waitFor();
  await tool('Add to List');assert.equal(await page.locator('#addDialog').isVisible(),false);
  await addShot();await canvas.waitFor({state:'visible'});
  await tool('Undo');await page.locator('#emptyScreenshots').waitFor();
  await tool('Undo');await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===1);
  await tool('Undo');await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===2);
  assert.equal(await cards().count(),beforeRemoval);
  await tool('Add to List');await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();
  await page.locator('#nextActionOverlay').waitFor();
  const result=await page.evaluate(async listId=>{
    const db=await import(chrome.runtime.getURL('src/db.js'));
    const exp=await import(chrome.runtime.getURL('src/export.js'));
    const intent=await import(chrome.runtime.getURL('src/intent.js'));
    const notes=await db.listNotes(listId);const list=await db.getSession(listId);
    // Long caption must retain its last line rather than truncate at ten lines.
    notes[0].generalComment = Array.from({length:25},(_,i)=>`Caption line ${i+1}`).join('\n');
    const archive=await exp.buildListArchive(list,notes);
    return { comments:notes[0].comments, filename:archive.filename, bytes:Array.from(new Uint8Array(await archive.blob.arrayBuffer())), summary:exp.reviewSummary(list,notes,'test.zip'), stamp:intent.localArchiveStamp(new Date(2026,8,24,23,59,5)) };
  },fixture.listId);
  assert.equal(result.comments[2].move.destination.height,result.comments[2].move.source.height/2);
  assert.equal(result.comments[0].options.changeId,result.comments[1].options.changeId);
  assert(result.summary.includes('directly below'));
  assert(result.summary.includes('Screenshot 2'));
  assert(result.summary.includes('Add an image upload field'));
  assert(result.summary.includes('Replace the contents of the marked area with an SEO tab'));
  assert(result.summary.includes('Show the marked item only when an image is added'));
  assert(result.summary.includes('Keep the marked area unchanged'));
  assert(result.filename.match(/^Annotator Desk\/articles-\d{4}-\d{2}-\d{2}-\d{6}\.zip$/));
  assert.equal(result.stamp,'2026-09-24-235905');
  await writeFile(join(output,'package.zip'),Buffer.from(result.bytes));
  // ZIP uses stored entries: inspect actual exported PNG dimensions and metadata.
  const zip=Buffer.from(result.bytes);const entries=new Map();let offset=0;
  while(zip.readUInt32LE(offset)===0x04034b50){
    const size=zip.readUInt32LE(offset+18),length=zip.readUInt16LE(offset+26),extra=zip.readUInt16LE(offset+28);
    const name=zip.subarray(offset+30,offset+30+length).toString();const start=offset+30+length+extra;
    entries.set(name,zip.subarray(start,start+size));offset=start+size;
  }
  const manifest=JSON.parse(entries.get('manifest.json').toString());
  assert.equal(manifest.schemaVersion,9);
  assert(manifest.items[0].comments.some(c=>c.type==='keep'&&c.instruction.includes('unchanged')));
  const caption=entries.get('screenshots/001-annotation.png');
  assert(caption.readUInt32BE(20)>1800,'Caption includes all lines beyond the former ten-line limit');
  assert(entries.get('annotations.md').toString().includes('image upload field'));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({checks:['Move fit, placement and half height','linked changes across screenshots','Add and Replace validation','conditional behavior','Keep unchanged','thumbnail hover trash and Undo','empty editor import','structured export and full captions','local descriptive filename'],output}));
} catch (error) {
  console.error(error);
  if (activePage) await activePage.screenshot({path:join(output,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  await browser.close();await rm(profile,{recursive:true,force:true});
}
