import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'), output=path.resolve('output/playwright/workflow-label-copy');
await mkdir(output,{recursive:true}); const profile=await mkdtemp(path.join(tmpdir(),'annotator-label-copy-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1600,height:1200},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);let page;const errors=[],checks=[];
const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  const listId=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Grid labels and image copy');const shots=[];
    for(const [id,width,height,color] of [['labels-a',1200,800,'#eef3ff'],['labels-b',800,600,'#c5f0d0']]){
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
      shots.push({id,width,height,originalBlob:await new Promise(resolve=>canvas.toBlob(resolve)),pageTitle:id,url:'https://example.com/labels',capturedAt:new Date().toISOString()});
    }
    await db.saveCapture({...shots[0],id:'labels-copy-capture',sessionId:list.id,initialScreenshots:shots});return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=labels-copy-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  const canvas=page.locator('#annotationCanvas'),overlay=page.locator('.annotation-overlay'),button=name=>page.getByRole('button',{name,exact:true}),tab=number=>page.getByRole('tab',{name:`Screenshot ${number}`,exact:true});
  async function point(x,y){const box=await canvas.boundingBox(),size=await canvas.evaluate(el=>[el.width,el.height]);return[box.x+x/size[0]*box.width,box.y+y/size[1]*box.height];}
  async function drag(x,y,x2,y2){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:4});await page.mouse.up();}
  await drag(100,100,900,500);await page.getByRole('button',{name:'Split box 1 into 4 columns',exact:true}).click();
  const rows=page.getByRole('spinbutton',{name:'Rows for box 1',exact:true});await rows.fill('2');await rows.press('Tab');
  await page.locator('.grid-label-controls summary').click();await button('Days of week').click();
  const morning=page.getByRole('textbox',{name:'Row 1 label for box 1',exact:true}),evening=page.getByRole('textbox',{name:'Row 2 label for box 1',exact:true});
  await morning.fill('Morning');await morning.press('Tab');assert(await evening.evaluate(el=>el===document.activeElement));await evening.fill('Evening');await evening.press('Tab');
  await page.waitForFunction(()=>document.querySelector('.annotation-overlay').textContent.includes('Thursday'));
  const labels=await overlay.locator('text').allTextContents();for(const label of ['Monday','Tuesday','Wednesday','Thursday','Morning','Evening'])assert(labels.includes(label),label);
  const gridRect=await overlay.locator('[data-group-id="region-1"] > rect').first().evaluate(el=>({x:+el.getAttribute('x'),y:+el.getAttribute('y'),width:+el.getAttribute('width'),height:+el.getAttribute('height')}));
  const samplePoints=await page.evaluate(async rect=>{
    const {gridLabelGeometry}=await import('../src/grid.js'),grid={columns:4,rows:2,columnLabels:['Monday','Tuesday','Wednesday','Thursday'],rowLabels:['Morning','Evening']};
    const chip=gridLabelGeometry(rect,grid,{scale:Math.max(1,800/720)})[0];
    return{line:[Math.round(rect.x+rect.width/4),Math.round(rect.y+rect.height*.35)],chip:[Math.floor(chip.x+2),Math.floor(chip.y+2)]};
  },gridRect);
  pass('Root label controls preserve focus and render all ordered column/row labels as SVG text');
  await tab(2).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===800);
  await button('Remove').click();await drag(50,50,250,150);
  await page.evaluate(points=>{
    window.copied=[];window.copyPoints=points;
    Object.defineProperty(navigator.clipboard,'write',{configurable:true,value:async items=>{
      const blob=await items[0].getType('image/png'),bitmap=await createImageBitmap(blob),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
      const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();const pixel=(x,y)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3);
      window.copied.push({size:[c.width,c.height],line:pixel(...window.copyPoints.line),chip:pixel(...window.copyPoints.chip),personal:pixel(400,200),outside:pixel(20,20)});
    }});
    Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.unexpectedTextClipboard=text;}});
  },samplePoints);
  await worker.evaluate(()=>{globalThis.unexpectedCopyDownloads=0;chrome.downloads.download=async()=>{globalThis.unexpectedCopyDownloads++;throw new Error('Unexpected download during clipboard test');};});
  async function copyAnnotated(number,duringCopy){const count=await page.evaluate(()=>window.copied.length);await tab(number).click({button:'right'});await page.locator('#copyAnnotatedButton').click();if(duringCopy)await duringCopy();await page.waitForFunction(n=>window.copied.length===n+1&&!document.querySelector('#editorApp').inert,count);return page.evaluate(()=>window.copied.at(-1));}
  await page.waitForFunction(()=>document.querySelector('#draftStatus').textContent==='Draft saved');
  const beforeDraft=await page.evaluate(async()=>{const {getEditorDraft}=await import('../src/editor-drafts.js');const draft=await getEditorDraft('labels-copy-capture');return{shapes:draft.state.shapes,active:draft.state.activeScreenshotId};});
  await page.evaluate(()=>{
    window.copyEncoding=false;window.delayNextCopy=true;window.originalCopyToBlob=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      if(this.dataset.annotationExport==='true'&&window.delayNextCopy){window.delayNextCopy=false;window.copyEncoding=true;return window.originalCopyToBlob.call(this,blob=>setTimeout(()=>callback(blob),1200),...args);}
      return window.originalCopyToBlob.call(this,callback,...args);
    };
  });
  let copy=await copyAnnotated(1,async()=>{await page.waitForFunction(()=>window.copyEncoding);
    assert.deepEqual(await canvas.evaluate(el=>[el.width,el.height]),[800,600],'Inactive PNG export must not replace the visible screenshot');
    assert.equal(await tab(2).getAttribute('aria-selected'),'true');
    assert(await page.locator('.annotation-overlay').isVisible());
    await page.keyboard.press('Control+z');await page.keyboard.press('Control+Enter');});
  await page.evaluate(()=>{HTMLCanvasElement.prototype.toBlob=window.originalCopyToBlob;});
  assert.deepEqual(copy.size,[1200,800]);assert(copy.line[0]>220&&copy.line[1]<110);assert(copy.chip.every(channel=>channel<100));
  assert.equal(await tab(2).getAttribute('aria-selected'),'true');assert.deepEqual(await canvas.evaluate(el=>[el.width,el.height]),[800,600]);
  assert.equal(await page.locator('#regionList .region-card').count(),2);assert.equal(await page.locator('#pageTitle').textContent(),'labels-b');
  const afterDraft=await page.evaluate(async id=>{const {getEditorDraft}=await import('../src/editor-drafts.js'),db=await import('../src/db.js'),draft=await getEditorDraft('labels-copy-capture');return{shapes:draft.state.shapes,active:draft.state.activeScreenshotId,savedNotes:(await db.listNotes(id)).length,textClipboard:window.unexpectedTextClipboard||null};},listId);
  assert.deepEqual(afterDraft.shapes,beforeDraft.shapes);assert.equal(afterDraft.active,beforeDraft.active);assert.equal(afterDraft.savedNotes,0);assert.equal(afterDraft.textClipboard,null);assert.equal(await worker.evaluate(()=>globalThis.unexpectedCopyDownloads),0);
  pass('Delayed annotated encoding blocks concurrent Undo/Complete and preserves annotation/draft/image identity');
  await button('Measure').click();await page.getByRole('combobox',{name:'Measurement ratio preset',exact:true}).selectOption('16:9');
  const personalBefore=await page.locator('.measurement-outline > rect').first().evaluate(el=>['x','y','width','height'].map(name=>el.getAttribute(name)));
  const zoomBefore=await canvas.getAttribute('data-view-scale');
  copy=await copyAnnotated(2);assert.deepEqual(copy.size,[800,600]);assert.deepEqual(copy.personal,[197,240,208]);
  copy=await copyAnnotated(1);assert.deepEqual(copy.size,[1200,800]);assert(copy.chip.every(channel=>channel<100));assert.equal(await tab(2).getAttribute('aria-selected'),'true');
  assert.equal(await canvas.getAttribute('data-view-scale'),zoomBefore);assert.deepEqual(await page.locator('.measurement-outline > rect').first().evaluate(el=>['x','y','width','height'].map(name=>el.getAttribute(name))),personalBefore);
  assert((await page.getByLabel('Measurement ratio',{exact:true}).textContent()).includes('16:9'));
  pass('Copy with annotations renders the clicked inactive image at full resolution, includes labels/dividers and restores view/Measure state without measurement pixels');
  await button('Back to annotations').click();await tab(1).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);await page.screenshot({path:path.join(output,'labeled-grid-editor.png')});
  await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const saved=await page.evaluate(async({id,points})=>{
    const db=await import('../src/db.js'),[note]=await db.listNotes(id),list=await db.getSession(id),exporter=await import('../src/export.js');
    const archive=await exporter.buildListArchive(list,[note]),bytes=new Uint8Array(await archive.blob.arrayBuffer()),view=new DataView(bytes.buffer);let offset=0,manifest,focused;
    while(offset+30<=bytes.length&&view.getUint32(offset,true)===0x04034b50){const length=view.getUint32(offset+18,true),nameLength=view.getUint16(offset+26,true),extraLength=view.getUint16(offset+28,true),start=offset+30,dataStart=start+nameLength+extraLength;
      const name=new TextDecoder().decode(bytes.slice(start,start+nameLength)),content=bytes.slice(dataStart,dataStart+length);
      if(name==='manifest.json')manifest=JSON.parse(new TextDecoder().decode(content));
      if(name==='screenshots/item-01-reference.png'){
        const bitmap=await createImageBitmap(new Blob([content],{type:'image/png'})),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
        focused={size:[c.width,c.height],chip:[...ctx.getImageData(...points.chip,1,1).data].slice(0,3),line:[...ctx.getImageData(...points.line,1,1).data].slice(0,3)};
      }offset=dataStart+length;
    }
    return{comments:note.comments,shapes:note.annotations,manifest,focused,summary:exporter.reviewSummary(list,[note],'labels.zip')};
  },{id:listId,points:samplePoints});
  assert.deepEqual(saved.comments[0].options.grid.columnLabels,['Monday','Tuesday','Wednesday','Thursday']);assert.deepEqual(saved.comments[0].options.grid.rowLabels,['Morning','Evening']);
  assert.equal(saved.shapes.length,2);assert.equal(saved.comments[1].type,'remove');
  assert(saved.summary.includes('Column labels (left to right): "Monday", "Tuesday", "Wednesday", "Thursday".'));assert(saved.summary.includes('Row labels (top to bottom): "Morning", "Evening".'));
  assert.deepEqual(saved.manifest.items[0].references[0].grids[0].columnLabels,saved.comments[0].options.grid.columnLabels);
  assert.deepEqual(saved.focused.size,[1200,800]);assert(saved.focused.chip.every(channel=>channel<100));assert(saved.focused.line[0]>220&&saved.focused.line[1]<110);
  assert.deepEqual(errors,[]);pass('Saved note, generated instructions, manifest and actual focused PNG retain all labels and original source resolution');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,copies:await page.evaluate(()=>window.copied),saved},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-label-copy-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
