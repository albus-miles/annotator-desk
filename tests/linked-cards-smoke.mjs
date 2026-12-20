import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
const root=resolve('.'), output=resolve('output/playwright/linked-cards');
await mkdir(output,{recursive:true});
const profile=await mkdtemp(join(tmpdir(),'annotator-linked-'));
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
  await draw(50,100);await cards.first().locator('textarea').fill('Keep the settings navigation visible.');
  await addScreenshot();await draw(80,150);
  await cards.nth(1).locator('textarea').fill('This was from clicking Connect a second workspace.');
  await cards.nth(1).getByRole('button',{name:'Apply elsewhere'}).click();await addScreenshot();await draw(100,200);
  assert.equal(await cards.count(),2,'Repeated boxes share one sidebar card');
  const shared=cards.nth(1);
  assert.equal(await shared.locator('textarea').count(),1);
  assert.equal(await shared.getByRole('button',{name:'Apply elsewhere'}).count(),1);
  await shared.getByRole('button',{name:'Box 2 · Screenshot 2',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[role="tab"][aria-label="Screenshot 2"]')?.getAttribute('aria-selected')==='true');
  assert.equal(await page.getByRole('tab',{name:'Screenshot 2',exact:true}).getAttribute('aria-selected'),'true');
  await shared.getByRole('button',{name:'Box 3 · Screenshot 3',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[role="tab"][aria-label="Screenshot 3"]')?.getAttribute('aria-selected')==='true');
  assert.equal(await page.getByRole('tab',{name:'Screenshot 3',exact:true}).getAttribute('aria-selected'),'true');
  await page.waitForFunction(()=>document.querySelector('#annotationCanvas').dataset.viewMode==='zoom');
  await shared.locator('textarea').fill('Both connections should open the same account picker.');
  await page.screenshot({path:join(output,'shared-comment-card.png')});
  // Removing the original target keeps the shared comment on the surviving target.
  await page.getByRole('tab',{name:'Screenshot 2',exact:true}).hover();
  await button('Remove Screenshot 2').click();
  await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===2&&!document.querySelector('#editorApp').inert);
  assert.equal(await cards.nth(1).locator('textarea').inputValue(),'Both connections should open the same account picker.');
  await button('Undo').click();await page.waitForFunction(()=>document.querySelectorAll('[role="tab"]').length===3);
  assert.equal(await cards.count(),2);
  // Target chips intentionally focus the referenced region. Return to the whole
  // image before drawing the separate Move pairs at distant image coordinates.
  await page.locator('#viewMode').selectOption('fit');
  // Repeated Move pairs retain individual navigation and redraw controls.
  await button('Select').click(); // Keep the preceding Box as a separate instruction.
  await button('Move').click();await draw(40,80);await draw(450,80);
  await cards.last().getByRole('button',{name:'Apply elsewhere'}).click();await draw(40,400);await draw(450,400);
  assert.equal(await cards.count(),3);
  await button('Redraw destination for box 5').click();await draw(650,470,160,90);
  assert.equal(await cards.count(),3);
  await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();
  await page.locator('#nextActionOverlay').waitFor();
  const note=await page.evaluate(async listId=>{
    const db=await import(chrome.runtime.getURL('src/db.js'));const [note]=await db.listNotes(listId);
    const exp=await import(chrome.runtime.getURL('src/export.js'));
    return {comments:note.comments,summary:exp.reviewSummary(await db.getSession(listId),[note],'test.zip')};
  },fixture.listId);
  assert.equal(note.comments.length,5,'All targets remain represented in export');
  assert.equal(note.comments[1].text,note.comments[2].text);
  assert.equal(note.comments[1].options.changeId,note.comments[2].options.changeId);
  assert(note.comments[4].move.destination.x>640);
  assert(note.summary.includes('item-02-reference.png')&&note.summary.includes('item-03-reference.png'));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({checks:['one comment card per linked instruction','target navigation across screenshots','shared edits','remove original target and Undo','separate redraw per Move pair','all targets preserved in export'],output}));
} catch(error) {
  console.error(error);if(page)await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});throw error;
} finally {await browser.close();await rm(profile,{recursive:true,force:true});}
