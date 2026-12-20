import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve('.'), output=path.resolve('output/playwright/copy-screenshot');
await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-copy-shot-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1100},
  args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000); let page; const errors=[],checks=[];
const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');
  const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  const fixture=await page.evaluate(async()=>{
    const db=await import('../src/db.js'), list=await db.createSession('Copy thumbnail');
    const image=async(id,width,height,color,type)=>{
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
      const originalBlob=await new Promise(resolve=>canvas.toBlob(resolve,type,.95));
      const bitmap=await createImageBitmap(originalBlob);ctx.drawImage(bitmap,0,0);bitmap.close();
      return{shot:{id,width,height,originalBlob,pageTitle:id,url:'https://example.com/copy',capturedAt:new Date().toISOString()},pixel:[...ctx.getImageData(20,20,1,1).data].slice(0,3)};
    };
    const a=await image('copy-a',1000,650,'#eef3ff','image/png'),b=await image('copy-b',640,900,'#ffe0b0','image/jpeg');
    await db.saveCapture({...a.shot,id:'copy-capture',sessionId:list.id,initialScreenshots:[a.shot,b.shot]});
    return{a:a.pixel,b:b.pixel};
  });
  await page.goto(`${origin}/pages/editor.html?capture=copy-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  // Exercise real ClipboardItem/Blob encoding but never alter the user's OS clipboard.
  await page.evaluate(()=>{
    window.copyResults=[];window.clipboardEntries=[];window.failCopy=false;
    Object.defineProperty(navigator.clipboard,'write',{configurable:true,value:async items=>{
      if(window.failCopy)throw new Error('Fixture clipboard failure');
      const blob=await items[0].getType('image/png'),bitmap=await createImageBitmap(blob),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
      const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
      window.copyResults.push({type:blob.type,width:c.width,height:c.height,pixel:[...ctx.getImageData(20,20,1,1).data].slice(0,3),mark:[...ctx.getImageData(100,140,1,1).data].slice(0,3)});
      window.clipboardEntries=items;
    }});
    Object.defineProperty(navigator.clipboard,'read',{configurable:true,value:async()=>window.clipboardEntries});
  });
  const canvas=page.locator('#annotationCanvas'),menu=page.getByRole('menu',{name:'Screenshot actions',exact:true});
  const tab=number=>page.getByRole('tab',{name:`Screenshot ${number}`,exact:true});
  const button=name=>page.getByRole('button',{name,exact:true});
  const item=name=>page.getByRole('menuitem',{name,exact:true});
  async function point(x,y){const r=await canvas.boundingBox(),size=await canvas.evaluate(el=>[el.width,el.height]);return[r.x+x/size[0]*r.width,r.y+y/size[1]*r.height];}
  async function drag(x,y,x2,y2){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:3});await page.mouse.up();}
  async function copy(number){const count=await page.evaluate(()=>window.copyResults.length);await tab(number).click({button:'right'});await item('Copy screenshot').click();await page.waitForFunction(n=>window.copyResults.length===n+1,count);return page.evaluate(()=>window.copyResults.at(-1));}
  await drag(100,100,300,200);await page.locator('#regionList textarea').fill('Preserve this draft.');
  let result=await copy(2);assert.deepEqual([result.width,result.height],[640,900]);assert.equal(result.type,'image/png');assert.deepEqual(result.pixel,fixture.b);
  assert.equal(await tab(1).getAttribute('aria-selected'),'true');assert.equal(await canvas.evaluate(el=>el.width),1000);
  assert.equal(await page.locator('#regionList textarea').inputValue(),'Preserve this draft.');
  pass('Inactive clicked thumbnail copies full image, normalizes JPEG to PNG, and leaves selection/draft untouched');

  await tab(1).click({button:'right'});assert(await item('Copy screenshot').evaluate(el=>el===document.activeElement));
  const menuBounds=await menu.boundingBox();assert(menuBounds.y+menuBounds.height<=1100);
  await page.keyboard.press('ArrowDown');assert(await item('Copy with annotations').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('ArrowDown');assert(await item('Rename screenshot').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('ArrowDown');assert(await item('Paste screenshot').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Home');await page.keyboard.press('Enter');await page.waitForFunction(()=>window.copyResults.length===2);
  result=await page.evaluate(()=>window.copyResults.at(-1));assert.deepEqual([result.width,result.height],[1000,650]);assert.deepEqual(result.mark,fixture.a);
  assert(await menu.isHidden());
  await button('Measure').click();await page.getByRole('combobox',{name:'Measurement ratio preset',exact:true}).selectOption('16:9');
  result=await copy(2);assert.deepEqual(result.pixel,fixture.b);assert((await page.getByLabel('Measurement ratio',{exact:true}).textContent()).includes('16:9'));
  await tab(1).click({button:'right'});await page.keyboard.press('Escape');assert(await menu.isHidden());assert.equal(await button('Measure').getAttribute('aria-pressed'),'true');
  assert(await tab(1).evaluate(el=>el===document.activeElement));await button('Back to annotations').click();
  pass('Keyboard menu navigation, viewport fit, clean image pixels and Measure state/Escape preservation');

  const strip=page.locator('#screenshotStrip');const bounds=await strip.boundingBox();
  await page.mouse.click(bounds.x+bounds.width/2,bounds.y+15,{button:'right'});assert(await item('Copy screenshot').isHidden());assert(await item('Paste screenshot').isVisible());
  await item('Paste screenshot').click();await tab(3).waitFor();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert);
  assert.deepEqual(await canvas.evaluate(el=>[el.width,el.height]),[640,900]);
  await tab(1).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===1000);
  await button('Crop').click();await drag(50,50,450,350);await button('Apply crop').click();await page.waitForFunction(()=>document.querySelector('#annotationCanvas').width===400&&!document.querySelector('#editorApp').inert);
  await tab(2).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===640);
  result=await copy(1);assert.deepEqual([result.width,result.height],[400,300]);assert.deepEqual(result.pixel,fixture.a);assert.equal(await tab(2).getAttribute('aria-selected'),'true');
  pass('Blank strip retains Paste, copied image round-trips at full size, and inactive cropped images copy their current crop');
  const count=await page.evaluate(()=>window.copyResults.length);await page.evaluate(()=>window.failCopy=true);
  await tab(1).click({button:'right'});await item('Copy screenshot').click();await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Could not copy'));
  assert.equal(await page.evaluate(()=>window.copyResults.length),count);assert(await menu.isHidden());assert.equal(await tab(2).getAttribute('aria-selected'),'true');
  await page.evaluate(()=>window.failCopy=false);await copy(1);
  await tab(1).click({button:'right'});await page.screenshot({path:path.join(output,'copy-screenshot-menu.png')});await page.keyboard.press('Escape');
  assert.equal(await page.locator('#regionList textarea').inputValue(),'Preserve this draft.');assert.deepEqual(errors,[]);
  pass('Clipboard failure reports cleanly and retry succeeds without losing annotations or changing the active image');
  const copies=await page.evaluate(()=>window.copyResults);await writeFile(path.join(output,'results.json'),JSON.stringify({checks,copies},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-copy-shot-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
