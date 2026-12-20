import { launchEditorTest, nativeButton } from './editor-harness.mjs';
import { mkdir,mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const output=path.resolve('output/playwright/parity-workflows');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-native-parity-'));
const browser=await launchEditorTest(profile);browser.setDefaultTimeout(20000);
let page;const errors=[],checks=[],geometryDiagnostics=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  browser.on('page',p=>p.on('pageerror',error=>errors.push(error.message)));
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  const contract=await page.evaluate(async()=>({windowId:await window.desktop.currentWindowId(),
    methods:['copyText','copyImage','pasteImage','saveArchive','openEditorFresh','openLists','currentWindowId','onAppendCapture'].map(key=>[key,typeof window.desktop[key]]),browserRuntime:typeof globalThis.chrome?.runtime}));
  assert(contract.windowId>0);assert(contract.methods.every(([,type])=>type==='function'));assert.equal(contract.browserRuntime,'undefined');
  await browser.clearClipboard();await page.evaluate(()=>window.desktop.copyText('isolated native clipboard'));assert.equal(await browser.clipboardText(),'isolated native clipboard');
  const windows=await browser.evaluateMain(({BrowserWindow})=>BrowserWindow.getAllWindows().map(win=>({opacity:win.getOpacity(),focused:win.isFocused()})));
  assert(windows.every(win=>win.opacity===0&&!win.focused));
  const listId=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),database=await db.openDatabase(),list=await db.createSession('Native parity workflows');
    if(database.version<2||!database.objectStoreNames.contains('recentCaptures'))throw new Error('Native DB upgrade/store missing');
    const shots=[];for(const[id,width,height,color]of[['native-a',1000,700,'#eef3ff'],['native-b',800,600,'#c5f0d0'],['native-tall',360,1800,'#ffe0b0']]){
      const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
      shots.push({id,width,height,originalBlob:await new Promise(resolve=>c.toBlob(resolve)),pageTitle:`Original ${id}`,url:`https://example.com/${id}`,capturedAt:new Date().toISOString()});
    }
    await db.saveCapture({...shots[0],id:'capture-native-parity',sessionId:list.id,initialScreenshots:shots});return list.id;
  });
  await page.goto(`${browser.origin}/pages/editor.html?capture=capture-native-parity`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  await browser.evaluateMain(({BrowserWindow},url)=>{const win=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL()===url);win.setContentSize(1600,1300);},page.url());
  pass('Real isolated Electron profile/DB/preload IPC and in-memory native clipboard; transparent inactive test windows');
  const canvas=page.locator('#annotationCanvas'),button=name=>nativeButton(page,name);
  const card=id=>page.locator(`#regionList .region-card[data-group-id="${id}"]`),tab=id=>page.locator(`#screenshotTabs [data-screenshot-id="${id}"] [role="tab"]`);
  async function point(x,y){const r=await canvas.boundingBox(),size=await canvas.evaluate(el=>[el.width,el.height]);return[r.x+x/size[0]*r.width,r.y+y/size[1]*r.height];}
  async function drag(x,y,x2,y2){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:4});await page.mouse.up();}
  async function choose(id,width){await tab(id).click();await page.waitForFunction(width=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===width,width);}
  async function stableCanvas(){await page.evaluate(()=>new Promise((resolve,reject)=>{let last='',same=0;const start=performance.now();function frame(){const canvas=document.querySelector('#annotationCanvas'),r=canvas.getBoundingClientRect(),next=JSON.stringify([r.x,r.y,r.width,r.height,canvas.width,canvas.height,canvas.dataset.viewScale]);same=next===last?same+1:0;last=next;if(same>=3&&!document.querySelector('#editorApp').inert)return resolve();if(performance.now()-start>5000)return reject(new Error('Canvas view did not settle'));requestAnimationFrame(frame);}requestAnimationFrame(frame);}));}
  async function geometry(stage){const result=await page.evaluate(()=>{const canvas=document.querySelector('#annotationCanvas'),region=document.querySelector('.annotation-region[data-group-id="region-1"]'),rect=region?.querySelector(':scope > rect'),bounds=canvas.getBoundingClientRect();return{box:rect?Object.fromEntries(['x','y','width','height'].map(key=>[key,+rect.getAttribute(key)])):null,stops:[...document.querySelectorAll('[data-group-id="region-1"] .grid-divider')].map(line=>({axis:line.dataset.axis,index:line.dataset.stopIndex,x1:+line.getAttribute('x1'),y1:+line.getAttribute('y1'),x2:+line.getAttribute('x2'),y2:+line.getAttribute('y2')})),canvas:{width:canvas.width,height:canvas.height,x:bounds.x,y:bounds.y,widthCSS:bounds.width,heightCSS:bounds.height,mode:canvas.dataset.viewMode,scale:canvas.dataset.viewScale},loading:!document.querySelector('#canvasLoading').hidden,inert:document.querySelector('#editorApp').inert,selected:[...document.querySelectorAll('#regionList .region-card')].filter(card=>card.classList.contains('selected')).map(card=>card.dataset.groupId),draft:document.querySelector('#draftStatus').textContent};});geometryDiagnostics.push({stage,...result});return result;}
  await page.locator('#viewMode').selectOption('actual');await page.waitForFunction(()=>document.querySelector('#annotationCanvas').dataset.viewMode==='actual'&&+document.querySelector('#annotationCanvas').dataset.viewScale===1);await stableCanvas();await drag(-20,100,500,400);
  let box=await page.locator('.annotation-region > rect').first().evaluate(el=>({x:+el.getAttribute('x'),y:+el.getAttribute('y'),width:+el.getAttribute('width'),height:+el.getAttribute('height')}));assert(Math.abs(box.x)<1);assert(Math.abs(box.width-500)<2);
  await page.getByRole('button',{name:'Split box 1 into 4 columns',exact:true}).click();await page.getByRole('spinbutton',{name:'Rows for box 1',exact:true}).fill('2');await page.getByRole('spinbutton',{name:'Rows for box 1',exact:true}).press('Tab');
  await card('region-1').locator('.grid-label-controls summary').click();await button('Days of week').click();
  await page.getByRole('textbox',{name:'Row 1 label for box 1',exact:true}).fill('Morning');await page.getByRole('textbox',{name:'Row 1 label for box 1',exact:true}).press('Tab');
  await card('region-1').locator('textarea').fill('Arrange this weekly section.');
  await card('region-1').locator('.box-controls summary').click();await page.getByRole('checkbox',{name:'Lock proportions for box 1',exact:true}).check();
  await page.getByRole('spinbutton',{name:'Width for box 1',exact:true}).fill('600');await page.getByRole('spinbutton',{name:'Width for box 1',exact:true}).press('Tab');
  await page.getByRole('checkbox',{name:'Lock size for box 1',exact:true}).check();assert(await page.getByRole('spinbutton',{name:'Height for box 1',exact:true}).isDisabled());
  await button('Select').click();await stableCanvas();await geometry('before-box-move');await drag(30,180,60,200);
  await page.waitForFunction(()=>{const rect=document.querySelector('.annotation-region[data-group-id="region-1"] > rect');return rect&&Math.abs(+rect.getAttribute('x')-30)<2&&Math.abs(+rect.getAttribute('y')-120)<2&&Math.abs(+rect.getAttribute('width')-600)<2&&Math.abs(+rect.getAttribute('height')-360)<2;});
  const moved=await geometry('after-box-move'),rail=moved.stops.find(stop=>stop.axis==='column'&&stop.index==='1');assert(Math.abs(rail.x1-330)<2,JSON.stringify(geometryDiagnostics));await stableCanvas();
  // Start at the rendered rail after the selected box and canvas view settle.
  await drag(rail.x1,moved.box.y+moved.box.height/4,390,moved.box.y+moved.box.height/4+30);await geometry('after-rail-drag');
  const stop=await page.locator('[data-group-id="region-1"] .grid-divider[data-axis="column"][data-stop-index="1"]').getAttribute('x1');assert(Math.abs(+stop-390)<2,JSON.stringify(geometryDiagnostics));
  assert((await page.locator('.annotation-overlay').textContent()).includes('Thursday'));
  pass('Outside-start drawing, SVG grid labels, unequal rail proportions and independent ratio/size locks');

  await choose('native-b',800);await button('Box').click();await drag(60,70,260,170);
  const handle=card('region-2').locator('.region-drag-handle');
  await handle.scrollIntoViewIfNeeded();
  const start=await handle.boundingBox(),target=await card('region-1').boundingBox();
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await page.mouse.down();
  try {
    await page.mouse.move(start.x+start.width/2,start.y-10,{steps:5});
    await page.mouse.move(target.x+40,target.y+18,{steps:8});
    await page.mouse.move(target.x+44,target.y+18);
    await page.locator('#regionList [data-group-id="region-1"].region-drop-target').waitFor({state:'attached'});
  } finally { await page.mouse.up(); }
  await page.waitForFunction(()=>document.querySelectorAll('#regionList .region-card').length===1);
  await drag(500,350,700,450);await card('region-3').locator('textarea').fill('Third instruction.');
  const source=card('region-3').locator('.item-order-handle');await source.scrollIntoViewIfNeeded();let from=await source.boundingBox();await page.mouse.move(from.x+15,from.y+10);await page.mouse.down();await page.mouse.move(from.x+30,from.y+13,{steps:3});await card('region-1').scrollIntoViewIfNeeded();const to=await card('region-1').boundingBox();await page.mouse.move(to.x+25,to.y+8,{steps:6});await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('#regionList .region-card').dataset.groupId==='region-3');
  await tab('native-a').click({button:'right'});await page.locator('#renameScreenshotButton').click();await page.getByRole('textbox',{name:'Screenshot name',exact:true}).fill('Native calendar');await button('Save name').click();
  assert.equal(await tab('native-a').getAttribute('aria-label'),'Screenshot 1 — Native calendar');assert.equal(await tab('native-b').getAttribute('aria-selected'),'true');
  await page.locator('#alignmentHost summary').click();await button('Align right').click();
  assert(Math.abs(await page.locator('[data-group-id="region-3"] > rect').first().evaluate(el=>+el.getAttribute('x'))-600)<2);
  await page.locator('#alignmentHost summary').click();await button('Undo').click();
  await page.waitForFunction(()=>Math.abs(+document.querySelector('[data-group-id="region-3"] > rect').getAttribute('x')-500)<2);
  pass('Native drag-to-link and written-card reorder stay distinct; named inactive screenshot retains number and selection');

  await button('Measure').click();await page.getByRole('combobox',{name:'Measurement type',exact:true}).selectOption('gap');await drag(300,200,420,260);assert((await page.getByLabel('Measurement ratio',{exact:true}).textContent()).includes('120'));
  await button('Copy measurement').click();assert((await browser.clipboardText()).includes('Horizontal'));
  await tab('native-a').click({button:'right'});await page.locator('#copyAnnotatedButton').click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#toast').textContent==='Annotated screenshot copied.');
  const copied=await browser.clipboardImage();assert(!copied.empty);assert.deepEqual(copied.size,{width:1000,height:700});
  const copiedPixels=await page.evaluate(async bytes=>{const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'})),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return{line:[...ctx.getImageData(180,246,1,1).data].slice(0,3),chip:[...ctx.getImageData(74,126,1,1).data].slice(0,3)};},copied.bytes);
  assert(copiedPixels.line[0]>220&&copiedPixels.line[1]<110);assert(copiedPixels.chip.every(channel=>channel<110));assert.equal(await tab('native-b').getAttribute('aria-selected'),'true');assert.equal(await button('Measure').getAttribute('aria-pressed'),'true');
  const strip=await page.locator('#screenshotStrip').boundingBox();await page.mouse.click(strip.x+strip.width/2,strip.y+15,{button:'right'});await page.locator('#pasteScreenshotButton').click();await page.waitForFunction(()=>document.querySelectorAll('#screenshotTabs [role="tab"]').length===4&&!document.querySelector('#editorApp').inert);
  await button('Back to annotations').click();
  pass('Gap measurement and real native text/PNG clipboard IPC, inactive annotated copy and image paste without OS clipboard access');

  await choose('native-tall',360);assert.equal(await canvas.getAttribute('data-view-mode'),'auto');assert(await page.locator('#canvasStage').evaluate(el=>el.scrollHeight>el.clientHeight));
  await page.locator('#canvasStage').evaluate(el=>el.scrollTop=500);await page.locator('#viewMode').selectOption('actual');await button('Zoom in').click();assert.equal(await canvas.getAttribute('data-view-scale'),'1.25');
  // Use the same native drag gesture, waiting for the visible insertion
  // marker before releasing the button on an inactive Electron window.
  const a=await tab('native-a').boundingBox(),t=await tab('native-tall').boundingBox();
  await page.mouse.move(a.x+25,a.y+15);
  await page.mouse.down();
  try {
    await page.mouse.move(a.x+40,a.y+15,{steps:3});
    await page.mouse.move(t.x+t.width-12,t.y+15,{steps:8});
    await page.mouse.move(t.x+t.width-8,t.y+15);
    await page.locator('#screenshotTabs .screenshot-tab-wrap:nth-child(4)[data-drop-side="before"]').waitFor({state:'attached'});
  } finally { await page.mouse.up(); }
  await page.waitForFunction(()=>document.querySelector('[data-screenshot-id="native-a"] [role=tab]').getAttribute('aria-label')==='Screenshot 3 — Native calendar');
  assert.equal(await tab('native-a').getAttribute('aria-label'),'Screenshot 3 — Native calendar');
  await page.getByRole('button',{name:'Show box 1',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('[data-screenshot-id="native-b"] [role="tab"]').getAttribute('aria-selected')==='true'&&document.querySelector('#annotationCanvas').dataset.viewMode==='zoom');
  await page.waitForFunction(()=>document.querySelector('#draftStatus').textContent==='Draft saved');
  const reloadDialogErrors=[],reloadDialogActions=[];
  // Electron's test-mode native policy owns the beforeunload decision. A second
  // CDP acceptance can race the document detaching after that native decision.
  const onReloadDialog=dialog=>{if(dialog.type()==='beforeunload')return;reloadDialogErrors.push(`Unexpected reload dialog: ${dialog.type()}`);reloadDialogActions.push(dialog.dismiss().catch(error=>reloadDialogErrors.push(error.message)));};
  page.on('dialog',onReloadDialog);await browser.evaluateMain(({app})=>{app.annotatorTestDiscardChanges=true;});
  try{await page.reload();await page.locator('#canvasLoading').waitFor({state:'hidden'});}
  finally{await browser.evaluateMain(({app})=>{app.annotatorTestDiscardChanges=false;});page.off('dialog',onReloadDialog);await Promise.all(reloadDialogActions);}
  assert.deepEqual(reloadDialogErrors,[]);
  assert.equal(await tab('native-a').getAttribute('aria-label'),'Screenshot 3 — Native calendar');assert.deepEqual(await page.locator('#regionList .region-card textarea').evaluateAll(nodes=>nodes.map(node=>node.value)),['Third instruction.','Arrange this weekly section.']);
  pass('Tall-image scroll/zoom, native screenshot reorder, click-to-focus and durable draft reload with names/order/links');
  await page.screenshot({path:path.join(output,'native-parity-editor.png')});
  await button('Add to List').click();await page.locator('#addDialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const exported=await page.evaluate(async id=>{
    const db=await import('../src/db.js'),[note]=await db.listNotes(id),list=await db.getSession(id),exp=await import('../src/export.js'),archive=await exp.buildListArchive(list,[note]);const filePath=await exp.downloadArchive(archive.blob,archive.filename);
    await window.desktop.copyText(exp.reviewSummary(list,[note],filePath));return{filePath,comments:note.comments,shapes:note.annotations,names:note.screenshots.map(shot=>({id:shot.id,name:shot.name||''})),size:archive.blob.size};
  },listId);
  assert.equal(exported.comments.length,3);assert.equal(exported.comments[0].text,'Third instruction.');assert.equal(exported.comments[1].options.changeId,exported.comments[2].options.changeId);assert.deepEqual(exported.comments[1].options.grid.columnLabels,['Monday','Tuesday','Wednesday','Thursday']);assert(Math.abs(exported.comments[1].options.grid.columnStops[1]-.6)<.01);
  const locked=exported.shapes.find(shape=>shape.groupId==='region-1');assert.deepEqual(locked.boxConstraints,{aspectLocked:true,sizeLocked:true});
  assert(path.resolve(exported.filePath).startsWith(path.join(profile,'downloads')+path.sep));const archiveBytes=await readFile(exported.filePath);assert.equal(archiveBytes.length,exported.size);await writeFile(path.join(output,'native-parity.zip'),archiveBytes);
  const summary=await browser.clipboardText();assert(summary.startsWith('Item 1 - Third instruction.'));assert(summary.includes('Screenshot 3 — Native calendar'));assert(!summary.includes('Gap '));
  const queue=await browser.newPage();await queue.locator('#archiveFile').waitFor({state:'attached'});const importedWindow=browser.waitForWindow();await queue.locator('#archiveFile').setInputFiles({name:'native-parity.zip',mimeType:'application/zip',buffer:archiveBytes});
  const imported=await importedWindow;imported.on('pageerror',error=>errors.push(error.message));await imported.waitForURL('**/editor.html?capture=*');await imported.locator('#canvasLoading').waitFor({state:'hidden'});
  assert(await imported.getByRole('tab',{name:'Screenshot 3 — Native calendar',exact:true}).isVisible());assert.deepEqual(await imported.locator('#regionList .region-card textarea').evaluateAll(nodes=>nodes.map(node=>node.value)),['Third instruction.','Arrange this weekly section.']);
  assert.deepEqual(errors,[]);pass('Native archive save and summary clipboard use sandbox output; queue ZIP import opens a fresh native editor with full state');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,contract,copiedPixels,exported,geometryDiagnostics},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(geometryDiagnostics.length)await writeFile(path.join(output,'geometry-failure.json'),JSON.stringify(geometryDiagnostics,null,2));if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-native-parity-'))throw new Error('Unexpected test profile');await rm(profile,{recursive:true,force:true});}
