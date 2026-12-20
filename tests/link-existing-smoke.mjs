import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/link-existing');
await mkdir(output,{recursive:true});
const temporaryRoot=path.resolve(tmpdir()),profile=await mkdtemp(path.join(temporaryRoot,'annotator-link-existing-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1400},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);
let page;const errors=[],checks=[];
checks.push=(...items)=>{console.log('PASS '+items.join('; '));return Array.prototype.push.apply(checks,items);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');
  const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin+'/pages/queue.html');
  const fixture=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Existing targets');
    const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=650;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#edf2fa';ctx.fillRect(0,0,1000,650);ctx.fillStyle='#224066';ctx.font='24px sans-serif';ctx.fillText('Existing boxes',40,50);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    await db.saveCapture({id:'link-capture',sessionId:list.id,originalBlob:blob,pageTitle:'Existing boxes',capturedAt:new Date().toISOString()});
    return {listId:list.id,bytes:[...new Uint8Array(await blob.arrayBuffer())]};
  });
  await page.goto(origin+'/pages/editor.html?capture=link-capture');await page.locator('#canvasLoading').waitFor({state:'hidden'});
  const canvas=page.locator('#annotationCanvas'),cards=page.locator('#regionList .region-card');
  const card=id=>page.locator(`#regionList .region-card[data-group-id="region-${id}"]`);
  const button=name=>page.getByRole('button',{name,exact:true});
  async function history(name,count){await button(name).click();await page.waitForFunction(n=>document.querySelectorAll('#regionList .region-card').length===n,count);}
  async function draw(x,y,w=180,h=75){
    const b=await canvas.boundingBox(),d=await canvas.evaluate(el=>[el.width,el.height]);const pt=(x,y)=>[b.x+x/d[0]*b.width,b.y+y/d[1]*b.height];
    await page.mouse.move(...pt(x,y));await page.mouse.down();await page.mouse.move(...pt(x+w,y+h),{steps:3});await page.mouse.up();
  }
  const text='Probably needs to be a little larger text size.';
  await draw(50,100);await card(1).locator('textarea').fill('Keep this separate.');
  await draw(300,100);await card(2).locator('textarea').fill(text);
  await card(2).getByRole('button',{name:'Apply elsewhere',exact:true}).click();await draw(550,100);
  await button('Box').click();await draw(50,300);
  assert.equal(await cards.count(),3);
  assert(await card(1).locator('.region-drag-handle').isDisabled());
  assert(await card(4).locator('.region-drag-handle').isEnabled());
  // Real mouse drag onto the destination textarea: text must not be inserted there.
  await card(4).locator('.region-drag-handle').dragTo(card(2).locator('textarea'));
  await page.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===2);
  assert.equal(await card(2).locator('textarea').inputValue(),text);
  assert.equal(await card(2).locator('[data-target-group]').count(),3);
  assert(await card(2).getByRole('button',{name:'Box 4 · Screenshot 1',exact:true}).isVisible());
  await history('Undo',3);assert.equal(await card(4).locator('textarea').inputValue(),'');
  await history('Redo',2);
  const revised='Keep all three marked labels larger and readable.';
  await card(2).locator('textarea').fill(revised);
  // A later shared edit must not write into the previously-independent empty box.
  await history('Undo',3);assert.equal(await card(4).locator('textarea').inputValue(),'');
  assert.equal(await card(2).locator('textarea').inputValue(),revised);
  await history('Redo',2);assert.equal(await card(2).locator('textarea').inputValue(),revised);
  checks.push('Box 4 joins boxes 2/3 by native drag; shared edits and Undo/Redo preserve original empty text');
  // Card eligibility must survive a screenshot switch, which renders while loading.
  await page.locator('#screenshotFiles').setInputFiles({name:'second.png',mimeType:'image/png',buffer:Buffer.from(fixture.bytes)});
  await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelectorAll('[role="tab"]').length===2);
  await button('Box').click();await draw(300,300);
  assert(await card(5).locator('.region-drag-handle').isEnabled());
  await page.getByRole('tab',{name:'Screenshot 1',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
  await page.getByRole('tab',{name:'Screenshot 2',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
  assert(await card(5).locator('.region-drag-handle').isEnabled());
  await card(5).locator('.region-drag-handle').dragTo(card(2));await page.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===2);
  assert(await card(2).getByRole('button',{name:'Box 5 · Screenshot 2',exact:true}).isVisible());
  checks.push('Existing box on another screenshot joins the same linked instruction after switching');
  // Reject incompatible tools instead of changing their intent.
  await button('Remove').click();await draw(600,300);
  await card(6).locator('.region-drag-handle').dragTo(card(2));
  assert.equal(await cards.count(),3);assert.equal(await card(6).locator('.move-kind').textContent(),'Remove item');
  // A written source is neither draggable nor replaceable. Clearing text enables it.
  await button('Box').click();await draw(50,480);await card(7).locator('textarea').fill('Independent instruction.');
  assert(await card(7).locator('.region-drag-handle').isDisabled());
  assert.equal(await card(7).getAttribute('draggable'),'false');
  await card(7).locator('textarea').fill('');assert(await card(7).locator('.region-drag-handle').isEnabled());
  await card(7).locator('.region-drag-handle').dragTo(card(1));
  await page.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===3);
  checks.push('Incompatible tools and independent text protected; clearing text enables linking');
  await page.screenshot({path:path.join(output,'linked-existing-boxes.png')});
  await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const result=await page.evaluate(async id=>{
    const db=await import('../src/db.js'),[note]=await db.listNotes(id);
    const exporter=await import('../src/export.js'),list=await db.getSession(id),archive=await exporter.buildListArchive(list,[note]);
    return{shapes:note.annotations,comments:note.comments,summary:exporter.reviewSummary(list,[note],'test.zip'),zip:[...new Uint8Array(await archive.blob.arrayBuffer())]};
  },fixture.listId);
  assert.equal(result.shapes.length,7);assert.equal(result.comments.length,7);
  for(const number of [2,3,4,5]){
    const comment=result.comments[number-1];assert.equal(comment.text,revised);assert.equal(comment.options.changeId,'region-2');
    assert(result.summary.includes(`screenshots/item-0${number}-reference.png`));
  }
  assert.equal(result.comments[5].type,'remove');assert.equal(result.comments[5].options.changeId,'region-6');
  assert.equal(result.comments[6].options.changeId,'region-1');assert.equal(result.comments[6].text,'Keep this separate.');
  const fourth=result.shapes.find(s=>s.groupId==='region-4');assert(Math.abs(fourth.x-50)<2&&Math.abs(fourth.y-300)<2);
  const fifth=result.shapes.find(s=>s.groupId==='region-5');assert.notEqual(fourth.screenshotId,fifth.screenshotId);
  const zip=Buffer.from(result.zip);for(const n of [2,3,4,5,7])assert(zip.includes(Buffer.from(`item-0${n}-reference.png`)));
  assert.deepEqual(errors,[]);checks.push('All outlines, numbering, screenshot IDs and focused export references retained');
  delete result.zip;await writeFile(path.join(output,'results.json'),JSON.stringify({checks,result,output},null,2));
  console.log(JSON.stringify({passed:checks.length,checks,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(temporaryRoot+path.sep)||!path.basename(profile).startsWith('annotator-link-existing-'))throw new Error('Unexpected test profile.');await rm(profile,{recursive:true,force:true});}
