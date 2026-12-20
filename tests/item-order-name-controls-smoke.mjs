import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/item-order-name-controls');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-item-order-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1200,height:1000},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(10000);let page;const errors=[];
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/welcome.html`);
  await page.evaluate(async()=>{
    const {createItemOrderControls}=await import('../pages/item-order-controls.js'),{createScreenshotNameDialog}=await import('../pages/screenshot-name-controls.js');
    document.body.replaceChildren();document.body.style.cssText='display:block;padding:20px;overflow:auto;background:#111827;color:white';
    const style=document.createElement('style');style.textContent='.card{position:relative;width:420px;height:95px;border:1px solid #718096;padding:10px;margin-bottom:12px}.region-heading{display:flex;justify-content:space-between}.item-order-handle{cursor:grab}.item-order-target{outline:2px solid cyan}dialog{min-width:400px}dialog input{display:block;width:100%}';document.head.append(style);
    window.reorders=[];window.legacyStarts=0;window.legacyDrops=0;window.orderBusy=false;
    const container=document.createElement('div');document.body.append(container);const order=createItemOrderControls({container,isBusy:()=>window.orderBusy,onReorder:event=>window.reorders.push(event)});
    for(const [index,id] of ['a','b','c'].entries()){
      const card=document.createElement('article');card.className='card';card.id='card-'+id;card.draggable=true;
      const heading=document.createElement('div');heading.className='region-heading';heading.textContent='Instruction '+id;card.append(heading);container.append(card);
      card.addEventListener('dragstart',event=>{window.legacyStarts++;event.dataTransfer.setData('application/x-annotator-region',id);event.dataTransfer.effectAllowed='link';});
      card.addEventListener('dragover',event=>{if([...event.dataTransfer.types].includes('application/x-annotator-region'))event.preventDefault();});
      card.addEventListener('drop',event=>{if([...event.dataTransfer.types].includes('application/x-annotator-region')){event.preventDefault();window.legacyDrops++;}});
      order.attach(card,{groupId:id,number:index+1});
    }
    window.renameCalls=[];window.renameReject=false;window.backgroundKeys=0;window.backgroundPastes=0;
    document.addEventListener('keydown',()=>window.backgroundKeys++);document.addEventListener('paste',()=>window.backgroundPastes++);
    window.shot={id:'shot-b',name:'',pageTitle:'Original <capture> title',url:'https://example.com/original'};
    window.nameDialog=createScreenshotNameDialog({onCommit(id,name){if(window.renameReject)return false;window.renameCalls.push({id,name});window.shot.name=name;}});
  });
  const handle=page.getByRole('button',{name:'Reorder item 1',exact:true}),target=page.locator('#card-c');
  let start=await handle.boundingBox(),end=await target.boundingBox();
  await page.mouse.move(start.x+20,start.y+10);await page.mouse.down();await page.mouse.move(end.x+70,end.y+end.height-8,{steps:8});
  assert.equal(await target.getAttribute('data-item-order-drop'),'after');await page.mouse.up();
  let state=await page.evaluate(()=>({order:window.reorders,starts:window.legacyStarts,drops:window.legacyDrops}));
  assert.deepEqual(state.order,[{sourceGroupId:'a',targetGroupId:'c',placement:'after'}]);assert.equal(state.starts,0);assert.equal(state.drops,0);assert.equal(await page.locator('[data-item-order-drop]').count(),0);
  await page.locator('#card-a').dragTo(page.locator('#card-b'));
  state=await page.evaluate(()=>({order:window.reorders,starts:window.legacyStarts,drops:window.legacyDrops}));assert.equal(state.order.length,1);assert.equal(state.starts,1);assert.equal(state.drops,1);
  await page.evaluate(()=>window.orderBusy=true);await handle.dragTo(target);assert.equal(await page.evaluate(()=>window.reorders.length),1);
  await page.evaluate(()=>window.nameDialog.open({...window.shot,number:2}));
  const input=page.getByRole('textbox',{name:'Screenshot name',exact:true});
  await input.fill('Temporary name');await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.evaluate(()=>window.renameCalls.length),0);
  await page.evaluate(()=>window.nameDialog.open({...window.shot,number:2}));await input.fill('  Calendar    — desktop  ');
  assert.equal(await page.locator('.screenshot-name-preview').textContent(),'Screenshot 2 — Calendar — desktop');
  await page.getByRole('button',{name:'Save name',exact:true}).click();await page.waitForFunction(()=>window.renameCalls.length===1);
  assert.equal(await page.evaluate(()=>window.shot.name),'Calendar — desktop');assert.equal(await page.evaluate(()=>window.shot.pageTitle),'Original <capture> title');assert.equal(await page.evaluate(()=>window.shot.url),'https://example.com/original');
  await page.evaluate(()=>window.nameDialog.open({...window.shot,number:2}));await input.fill('x'.repeat(121));assert(await page.getByRole('button',{name:'Save name',exact:true}).isDisabled());assert((await page.getByRole('alert').textContent()).includes('120'));
  await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.evaluate(()=>window.renameCalls.length),1);
  await page.evaluate(()=>window.nameDialog.open({...window.shot,number:2}));await input.fill('');await page.getByRole('button',{name:'Save name',exact:true}).click();await page.waitForFunction(()=>window.renameCalls.length===2);assert.equal(await page.evaluate(()=>window.shot.name),'');
  await page.evaluate(()=>window.nameDialog.open({...window.shot,number:2}));await input.fill('Cancel by Escape');
  await input.evaluate(el=>el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true})));await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>window.renameCalls.length),2);
  assert.equal(await page.evaluate(()=>window.backgroundKeys),0);assert.equal(await page.evaluate(()=>window.backgroundPastes),0);assert.equal(await page.locator('capture').count(),0);
  await page.evaluate(()=>{window.renameReject=true;window.nameDialog.open({...window.shot,number:2});});await input.fill('Retry rename');await page.getByRole('button',{name:'Save name',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.screenshot-name-dialog [role="alert"]').textContent.includes('Could not rename'));assert(await page.getByRole('dialog',{name:'Rename screenshot',exact:true}).isVisible());assert.equal(await page.evaluate(()=>window.renameCalls.length),2);
  await page.evaluate(()=>window.renameReject=false);await page.getByRole('button',{name:'Save name',exact:true}).click();await page.waitForFunction(()=>window.renameCalls.length===3);assert.equal(await page.evaluate(()=>window.shot.name),'Retry rename');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:6,checks:['Native explicit reorder handle routes independently of drag-to-link','Legacy link drag remains available','Busy reorder guard','Rename Save preserves provenance and screenshot number','Cancel/Escape/length limits/blank-name reset','Modal editing isolation and rejected-save retry'],output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-item-order-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
