import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.resolve('.'),output=path.resolve('output/playwright/editor-view');
await mkdir(output,{recursive:true});
const temporaryRoot=path.resolve(tmpdir());
const profile=await mkdtemp(path.join(temporaryRoot,'annotator-view-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:960},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`]});
browser.setDefaultTimeout(15000);
let page;const errors=[],checks=[];
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');
  const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  const listId=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Readable sections');
    const image=async(width,height,title)=>{
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#eef3ff';ctx.fillRect(0,0,width,height);
      ctx.fillStyle='#143450';ctx.font='20px sans-serif';
      for(let y=50;y<height;y+=150){ctx.fillText(title+' · '+y,20,y);ctx.fillRect(20,y+20,width-40,2);}
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      return{id:title,originalBlob:blob,width,height,pageTitle:title,capturedAt:new Date().toISOString(),url:'https://example.com/sections',devicePixelRatio:1};
    };
    const shots=[await image(360,2400,'Mobile section'),await image(1000,650,'Overview')];
    await db.saveCapture({...shots[0],id:'view-capture',sessionId:list.id,initialScreenshots:shots});
    return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=view-capture`);
  await page.locator('#canvasLoading').waitFor({state:'hidden'});
  const canvas=page.locator('#annotationCanvas'),stage=page.locator('#canvasStage');
  const baseline={toolbar:await page.locator('.annotation-toolbar').boundingBox(),strip:await page.locator('#screenshotStrip').boundingBox()};
  assert((await canvas.boundingBox()).width>=360);
  assert(await stage.evaluate(el=>el.scrollHeight>el.clientHeight*2));
  assert.equal(await canvas.getAttribute('data-view-mode'),'auto');
  checks.push('Tall mobile sections open at readable width with scrolling');
  await page.locator('#viewMode').selectOption('actual');
  async function reveal(y){
    await stage.evaluate((el,y)=>{const c=document.querySelector('#annotationCanvas');el.scrollTop=parseFloat(c.style.top)+y*Number(c.dataset.viewScale)-el.clientHeight/2;},y);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  }
  async function drag(x1,y1,x2,y2){
    const b=await canvas.boundingBox(),dimensions=await canvas.evaluate(el=>[el.width,el.height]);
    const point=(x,y)=>[b.x+x/dimensions[0]*b.width,b.y+y/dimensions[1]*b.height];
    await page.mouse.move(...point(x1,y1));await page.mouse.down();await page.mouse.move(...point(x2,y2),{steps:4});await page.mouse.up();
  }
  await reveal(1450);await drag(50,1400,170,1500);
  await page.locator('#regionList textarea').fill('Keep this mobile section readable.');
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  assert.equal(await canvas.getAttribute('data-view-scale'),'1.25');
  await reveal(1500);await drag(170,1500,210,1560);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  const savedScroll=await stage.evaluate(el=>el.scrollTop);
  await page.getByRole('tab',{name:'Screenshot 2',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===1000);
  assert.equal(await canvas.getAttribute('data-view-mode'),'auto');
  assert((await canvas.boundingBox()).height<=await stage.evaluate(el=>el.clientHeight));
  await page.getByRole('tab',{name:'Screenshot 1',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===360);
  assert.equal(await canvas.getAttribute('data-view-scale'),'1.25');
  assert(Math.abs(await stage.evaluate(el=>el.scrollTop)-savedScroll)<2);
  checks.push('Drawing and edge/corner resizing while scrolled and zoomed; per-screenshot view restored');
  const stageBounds=await stage.boundingBox(),point={x:stageBounds.x+stageBounds.width/2,y:stageBounds.y+stageBounds.height/2};
  const anchor=()=>canvas.evaluate((el,p)=>{const b=el.getBoundingClientRect();return{x:(p.x-b.x)/b.width*el.width,y:(p.y-b.y)/b.height*el.height};},point);
  const before=await anchor();
  await page.mouse.move(point.x,point.y);await page.keyboard.down('Control');await page.mouse.wheel(0,-100);await page.keyboard.up('Control');
  await page.waitForFunction(()=>Number(document.querySelector('#annotationCanvas').dataset.viewScale)>1.25);
  const after=await anchor();assert(Math.abs(before.x-after.x)<2&&Math.abs(before.y-after.y)<2);
  await page.locator('#viewMode').selectOption('fit');
  assert(await stage.evaluate(el=>el.scrollHeight<=el.clientHeight+1));
  await page.locator('#viewMode').selectOption('width');
  assert(Math.abs((await canvas.boundingBox()).width-(await stage.evaluate(el=>el.clientWidth))-(-56))<2);
  assert(await stage.evaluate(el=>el.scrollHeight>el.clientHeight*2));
  assert.deepEqual(await page.locator('.annotation-toolbar').boundingBox(),baseline.toolbar);
  assert.deepEqual(await page.locator('#screenshotStrip').boundingBox(),baseline.strip);
  checks.push('Fit whole/width toggles, pointer-anchored Ctrl-wheel zoom, fixed toolbar and thumbnails');
  await page.locator('#viewMode').selectOption('actual');await reveal(1500);
  await page.getByRole('button',{name:'Crop',exact:true}).click();await drag(30,1300,250,1700);
  await page.locator('#applyCropButton').click();
  await page.waitForFunction(()=>document.querySelector('#annotationCanvas').width===220);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#annotationCanvas').height===2400);
  await reveal(1500);
  await page.screenshot({path:path.join(output,'readable-mobile-section.png')});
  await page.locator('#addToListButton').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();
  await page.locator('#nextActionOverlay').waitFor();
  const note=await page.evaluate(async id=>{
    const [note]=await (await import('../src/db.js')).listNotes(id);
    return{shapes:note.annotations,comments:note.comments,screenshots:await Promise.all(note.screenshots.map(async shot=>{const bitmap=await createImageBitmap(shot.annotatedBlob);const size=[bitmap.width,bitmap.height];bitmap.close();return size;}))};
  },listId);
  assert.equal(note.shapes.length,1);
  for(const [key,value]of Object.entries({x:50,y:1400,width:160,height:160}))assert(Math.abs(note.shapes[0][key]-value)<2,`${key}: ${note.shapes[0][key]}`);
  assert.equal(note.comments[0].text,'Keep this mobile section readable.');
  assert.deepEqual(note.screenshots,[[360,2400],[1000,650]]);
  assert.deepEqual(errors,[]);checks.push('Crop/Undo while scrolled; saved annotations and images retain original pixel coordinates/resolution');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,note,output},null,2));
  console.log(JSON.stringify({passed:checks.length,checks,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(temporaryRoot+path.sep)||!path.basename(profile).startsWith('annotator-view-'))throw new Error('Unexpected test profile.');await rm(profile,{recursive:true,force:true});}
