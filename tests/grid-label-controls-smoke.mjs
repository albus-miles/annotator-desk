import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/grid-label-controls');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-grid-labels-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1200,height:1000},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(10000);let page;const errors=[];
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/welcome.html`);
  await page.evaluate(async()=>{
    const {appendGridLabelControls}=await import('../pages/grid-label-controls.js');const {drawGrid,gridLabelGeometry}=await import('../src/grid.js');
    document.body.replaceChildren();document.body.style.cssText='padding:20px;overflow:auto;background:#111827;color:white;display:block;';
    const card=document.createElement('article');card.style.cssText='width:420px;margin-bottom:20px;';document.body.append(card);
    const canvas=document.createElement('canvas');canvas.width=900;canvas.height=500;document.body.append(canvas);
    window.labelState={grid:{columns:4,rows:2,columnStops:[.2,.5,.7]},history:[]};
    const draw=()=>{const ctx=canvas.getContext('2d');ctx.fillStyle='#eef3ff';ctx.fillRect(0,0,900,500);drawGrid(ctx,{x:10,y:10,width:880,height:480},window.labelState.grid);};
    window.labelControls=appendGridLabelControls(card,{grid:window.labelState.grid,groupNumber:3,onChange(next,options){window.labelState.grid=next;window.labelState.history.push({grid:structuredClone(next),options});draw();}});
    window.labelGeometry=()=>gridLabelGeometry({x:10,y:10,width:880,height:480},window.labelState.grid);draw();
  });
  await page.locator('.grid-label-controls summary').click();
  const first=page.getByRole('textbox',{name:'Column 1 label for box 3',exact:true});
  await first.fill('Monday');await first.press('Tab');assert(await page.getByRole('textbox',{name:'Column 2 label for box 3',exact:true}).evaluate(el=>el===document.activeElement));
  await page.getByRole('textbox',{name:'Column 2 label for box 3',exact:true}).fill('Tuesday');await page.getByRole('textbox',{name:'Column 2 label for box 3',exact:true}).press('Tab');
  await page.getByRole('textbox',{name:'Row 1 label for box 3',exact:true}).fill('Morning');await page.getByRole('textbox',{name:'Row 1 label for box 3',exact:true}).press('Tab');
  let state=await page.evaluate(()=>window.labelState);assert.equal(state.history.length,3);assert.deepEqual(state.grid.columnStops,[.2,.5,.7]);assert.deepEqual(state.grid.rowLabels,['Morning','']);
  assert(state.history.every(item=>item.options.refresh===false));
  await page.getByRole('button',{name:'Days of week',exact:true}).click();state=await page.evaluate(()=>window.labelState);
  assert.deepEqual(state.grid.columnLabels,['Monday','Tuesday','Wednesday','Thursday']);assert.deepEqual(state.grid.rowLabels,['Morning','']);
  await page.evaluate(()=>{window.labelControls.update({...window.labelState.grid,columns:2});});
  assert.equal(await page.getByRole('textbox').count(),4);assert.equal(await first.inputValue(),'Monday');
  await page.evaluate(()=>{window.labelControls.update(window.labelState.grid);});
  const png=await page.locator('canvas').screenshot();await writeFile(path.join(output,'labeled-grid.png'),png);
  const pixels=await page.locator('canvas').evaluate(canvas=>{const ctx=canvas.getContext('2d');const first=window.labelGeometry().find(label=>label.axis==='column');return [...ctx.getImageData(Math.floor(first.x+2),Math.floor(first.y+2),1,1).data].slice(0,3);});
  assert(pixels[0]<80&&pixels[1]<80&&pixels[2]<100);
  await page.getByRole('button',{name:'Clear labels',exact:true}).click();state=await page.evaluate(()=>window.labelState);assert.equal(state.grid.columnLabels,undefined);assert.equal(state.grid.rowLabels,undefined);assert.deepEqual(state.grid.columnStops,[.2,.5,.7]);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:5,checks:['Commit once per label without losing next-input focus','Preserve stops/other-axis labels','Days-of-week and clear controls','Count update keeps retained values','Raster chips render inside grid'],output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-grid-labels-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
