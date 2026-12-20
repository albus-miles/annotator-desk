import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/editor-order-name');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-order-name-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1600,height:1500},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);let page;const errors=[],checks=[];
const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  const listId=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Ordered named screenshots'),shots=[];
    for(const [id,width,height,pageTitle,url,color] of [['order-name-a',1000,700,'Original desktop title','https://example.com/desktop','#eef3ff'],['order-name-b',800,600,'Original mobile title','https://example.com/mobile','#c5f0d0']]){
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
      shots.push({id,width,height,pageTitle,url,originalBlob:await new Promise(resolve=>canvas.toBlob(resolve)),capturedAt:new Date().toISOString()});
    }
    await db.saveCapture({...shots[0],id:'order-name-capture',sessionId:list.id,initialScreenshots:shots});return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=order-name-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  const canvas=page.locator('#annotationCanvas'),cards=page.locator('#regionList .region-card'),card=id=>page.locator(`#regionList .region-card[data-group-id="${id}"]`);
  const tab=id=>page.locator(`#screenshotTabs [data-screenshot-id="${id}"] [role="tab"]`),button=name=>page.getByRole('button',{name,exact:true});
  async function point(x,y){const b=await canvas.boundingBox(),size=await canvas.evaluate(el=>[el.width,el.height]);return[b.x+x/size[0]*b.width,b.y+y/size[1]*b.height];}
  async function drag(x,y,x2,y2){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:4});await page.mouse.up();}
  async function choose(id,width){await tab(id).click();await page.waitForFunction(width=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===width,width);}
  const order=()=>cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.groupId));
  async function awaitOrder(expected){await page.waitForFunction(expected=>[...document.querySelectorAll('#regionList .region-card')].map(node=>node.dataset.groupId).join('|')===expected,expected.join('|'));}
  async function reorder(source,target,placement){
    const handle=card(source).locator('.item-order-handle');await handle.scrollIntoViewIfNeeded();const from=await handle.boundingBox();
    await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();await page.mouse.move(from.x+from.width/2+12,from.y+from.height/2+3,{steps:3});
    // Keep a real native drag active while revealing the destination in a long panel.
    await card(target).scrollIntoViewIfNeeded();const to=await card(target).boundingBox();await page.mouse.move(to.x+30,placement==='before'?to.y+8:to.y+to.height-8,{steps:8});await page.mouse.up();
  }
  await drag(50,80,230,170);await card('region-1').locator('textarea').fill('First instruction.');
  await drag(300,80,480,170);await card('region-2').locator('textarea').fill('Linked instruction.');
  await card('region-2').getByRole('button',{name:'Apply elsewhere',exact:true}).click();await drag(550,80,730,170);
  await button('Select').click();await button('Move').click();await drag(80,350,240,430);await choose('order-name-b',800);
  await tab('order-name-a').click({button:'right'});await page.locator('#renameScreenshotButton').click();await page.getByRole('textbox',{name:'Screenshot name',exact:true}).fill('Cancel pending name');await page.keyboard.press('Escape');
  assert.equal(await canvas.getAttribute('data-move-step'),'destination');assert.equal(await tab('order-name-a').getAttribute('aria-label'),'Screenshot 1');
  await drag(500,250,700,350);
  await card('region-4').locator('textarea').fill('Move item.');assert.equal(await cards.count(),3);
  assert(await card('region-1').locator('.region-drag-handle').isDisabled());assert(await card('region-4').locator('.item-order-handle').isVisible());

  await tab('order-name-a').click({button:'right'});await page.locator('#renameScreenshotButton').click();await page.getByRole('textbox',{name:'Screenshot name',exact:true}).fill('Calendar desktop');
  await page.getByRole('button',{name:'Save name',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-screenshot-id="order-name-a"] [role="tab"]').getAttribute('aria-label').includes('Calendar desktop'));
  assert.equal(await tab('order-name-a').getAttribute('aria-label'),'Screenshot 1 — Calendar desktop');assert.equal(await tab('order-name-b').getAttribute('aria-selected'),'true');assert.equal(await page.locator('#pageTitle').textContent(),'Original mobile title');
  await tab('order-name-b').click({button:'right'});await page.locator('#renameScreenshotButton').click();await page.getByRole('textbox',{name:'Screenshot name',exact:true}).fill('Do not save');await button('Cancel').click();assert.equal(await tab('order-name-b').getAttribute('aria-label'),'Screenshot 2');
  await button('Undo').click();await page.waitForFunction(()=>document.querySelector('[data-screenshot-id="order-name-a"] [role="tab"]').getAttribute('aria-label')==='Screenshot 1');
  await button('Redo').click();await page.waitForFunction(()=>document.querySelector('[data-screenshot-id="order-name-a"] [role="tab"]').getAttribute('aria-label').includes('Calendar desktop'));
  pass('Actual Rename context action keeps screenshot number, inactive selection and provenance; Cancel and Undo/Redo work');

  await reorder('region-4','region-1','before');await awaitOrder(['region-4','region-1','region-2']);
  assert.equal(await card('region-4').locator('.region-number').textContent(),'1');assert.equal(await cards.count(),3);
  const selected=()=>page.locator('.annotation-selection > rect').first().evaluate(el=>({x:+el.getAttribute('x'),y:+el.getAttribute('y'),width:+el.getAttribute('width'),height:+el.getAttribute('height')}));
  let selection=await selected();assert(Math.abs(selection.x-500)<2&&Math.abs(selection.y-250)<2&&Math.abs(selection.width-200)<2);
  assert.equal(await tab('order-name-b').getAttribute('aria-selected'),'true');assert(await card('region-4').evaluate(el=>el.classList.contains('selected')));
  await reorder('region-2','region-4','after');await awaitOrder(['region-4','region-2','region-1']);assert.equal(await cards.count(),3);
  assert.equal(await card('region-1').locator('.region-number').textContent(),'4');selection=await selected();assert(Math.abs(selection.x-500)<2&&Math.abs(selection.y-250)<2);
  assert.equal(await card('region-2').locator('textarea').inputValue(),'Linked instruction.');assert.equal(await card('region-4').locator('textarea').inputValue(),'Move item.');
  await button('Undo').click();await awaitOrder(['region-4','region-1','region-2']);await button('Redo').click();await awaitOrder(['region-4','region-2','region-1']);
  pass('Written-card native reorder supports before/after, moves linked sets/Move pairs together and preserves selection, numbering and Undo/Redo without linking');

  await page.waitForFunction(async()=>{const {getEditorDraft}=await import('../src/editor-drafts.js'),draft=await getEditorDraft('order-name-capture');return draft?.state.shapes.map(shape=>shape.groupId).join('|')==='region-4|region-4|region-2|region-3|region-1'&&draft.state.screenshots[0].name==='Calendar desktop';});
  await page.reload();await page.locator('#canvasLoading').waitFor({state:'hidden'});await awaitOrder(['region-4','region-2','region-1']);assert.equal(await tab('order-name-a').getAttribute('aria-label'),'Screenshot 1 — Calendar desktop');assert.equal(await tab('order-name-b').getAttribute('aria-selected'),'true');
  const provenance=await page.evaluate(async()=>{const {getEditorDraft}=await import('../src/editor-drafts.js'),draft=await getEditorDraft('order-name-capture');return draft.state.screenshots.map(shot=>({name:shot.name||'',pageTitle:shot.pageTitle,url:shot.url}));});
  assert.equal(provenance[0].pageTitle,'Original desktop title');assert.equal(provenance[0].url,'https://example.com/desktop');assert.equal(provenance[1].name,'');
  await page.screenshot({path:path.join(output,'reordered-named-editor.png')});
  pass('Draft reload preserves new card order, active screenshot and custom name separately from original page title/URL');
  await button('Add to List').click();await page.locator('#addDialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const exported=await page.evaluate(async id=>{
    const db=await import('../src/db.js'),[note]=await db.listNotes(id),list=await db.getSession(id),exporter=await import('../src/export.js'),archive=await exporter.buildListArchive(list,[note]);
    const bytes=new Uint8Array(await archive.blob.arrayBuffer()),view=new DataView(bytes.buffer);let offset=0,manifest;
    while(offset+30<=bytes.length&&view.getUint32(offset,true)===0x04034b50){const length=view.getUint32(offset+18,true),nameLength=view.getUint16(offset+26,true),extraLength=view.getUint16(offset+28,true),start=offset+30,dataStart=start+nameLength+extraLength;if(new TextDecoder().decode(bytes.slice(start,start+nameLength))==='manifest.json')manifest=JSON.parse(new TextDecoder().decode(bytes.slice(dataStart,dataStart+length)));offset=dataStart+length;}
    const importer=await import('../src/import-archive.js'),reopened=await importer.importAnnotatorArchive(archive.blob,{filename:'ordered-named.zip'}),{getEditorDraft}=await import('../src/editor-drafts.js'),draft=await getEditorDraft(reopened.captureId);
    return{comments:note.comments,shapes:note.annotations,manifest,summary:exporter.reviewSummary(list,[note],'ordered-named.zip'),reopened,importedNames:draft.state.screenshots.map(shot=>({name:shot.name||'',pageTitle:shot.pageTitle,url:shot.url})),importedText:Object.values(draft.state.comments)};
  },listId);
  assert.deepEqual(exported.comments.map(comment=>comment.groupId),['region-4','region-2','region-3','region-1']);assert.deepEqual(exported.comments.map(comment=>comment.number),[1,2,3,4]);
  assert.deepEqual(exported.comments.map(comment=>comment.text),['Move item.','Linked instruction.','Linked instruction.','First instruction.']);
  assert.equal(exported.comments[0].type,'move');assert.equal(exported.comments[0].move.source.screenshotId,'order-name-a');assert.equal(exported.comments[0].move.destination.screenshotId,'order-name-b');assert.equal(exported.comments[1].options.changeId,exported.comments[2].options.changeId);
  assert.equal(exported.manifest.items[0].screenshots[0].name,'Calendar desktop');assert.equal(exported.manifest.items[0].screenshots[0].title,'Original desktop title');assert(exported.summary.includes('Screenshot 1 — Calendar desktop'));
  assert.deepEqual(exported.importedNames,provenance);assert.deepEqual(exported.importedText,['Move item.','Linked instruction.','Linked instruction.','First instruction.']);
  const reopenedPage=await browser.newPage();reopenedPage.on('pageerror',error=>errors.push(error.message));await reopenedPage.goto(`${origin}/pages/editor.html?capture=${exported.reopened.captureId}`);await reopenedPage.locator('#canvasLoading').waitFor({state:'hidden'});
  assert(await reopenedPage.getByRole('tab',{name:'Screenshot 1 — Calendar desktop',exact:true}).isVisible());assert.equal(await reopenedPage.locator('#pageTitle').textContent(),'Original desktop title');
  assert.deepEqual(await reopenedPage.locator('#regionList .region-card textarea').evaluateAll(nodes=>nodes.map(node=>node.value)),['Move item.','Linked instruction.','First instruction.']);
  assert.deepEqual(errors,[]);pass('Actual ZIP and reopening preserve custom names/provenance, ordered comments, linked instruction identity and cross-screenshot Move geometry');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,provenance,exported},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-order-name-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
