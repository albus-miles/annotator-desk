import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve('.'),output=path.resolve('output/playwright/workflow-navigation-alignment');
await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-navigation-alignment-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1100},
  args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);let page;const errors=[],checks=[];
const near=(actual,expected,label='coordinate')=>assert(Math.abs(actual-expected)<2,`${label}: ${actual} should be near ${expected}`);
const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
  let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');
  const origin=`chrome-extension://${new URL(worker.url()).host}`;
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
  const listId=await page.evaluate(async()=>{
    const db=await import('../src/db.js'),list=await db.createSession('Navigation and layout');
    const shots=[];
    for(const [id,width,height] of [['navigation-tall',360,2400],['alignment-overview',1000,650]]){
      const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');ctx.fillStyle='#eef3ff';ctx.fillRect(0,0,width,height);
      ctx.fillStyle='#20344e';ctx.font='20px sans-serif';for(let y=50;y<height;y+=200)ctx.fillText(`Reference ${y}`,20,y);
      shots.push({id,width,height,originalBlob:await new Promise(resolve=>c.toBlob(resolve)),pageTitle:id,url:'https://example.com/layout',capturedAt:new Date().toISOString()});
    }
    await db.saveCapture({...shots[0],id:'navigation-alignment-capture',sessionId:list.id,initialScreenshots:shots});return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=navigation-alignment-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
  const canvas=page.locator('#annotationCanvas'),stage=page.locator('#canvasStage'),host=page.locator('#alignmentHost');
  const button=name=>page.getByRole('button',{name,exact:true});
  const shape=number=>page.locator(`.annotation-region[data-group-id="region-${number}"] > rect`).first();
  const rect=number=>shape(number).evaluate(el=>({x:+el.getAttribute('x'),y:+el.getAttribute('y'),width:+el.getAttribute('width'),height:+el.getAttribute('height')}));
  async function point(x,y){const b=await canvas.boundingBox(),d=await canvas.evaluate(el=>[el.width,el.height]);return[b.x+x/d[0]*b.width,b.y+y/d[1]*b.height];}
  async function drag(x,y,x2,y2,release=true){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(x2,y2),{steps:5});if(release)await page.mouse.up();}
  async function click(x,y,shift=false){if(shift)await page.keyboard.down('Shift');await page.mouse.click(...await point(x,y));if(shift)await page.keyboard.up('Shift');}
  async function openAlignment(){if(!await host.locator('details').evaluate(el=>el.open))await host.locator('summary').click();}
  async function closeAlignment(){if(await host.locator('details').evaluate(el=>el.open))await host.locator('summary').click();}
  async function history(name,number,key,value){await button(name).click();await page.waitForFunction(({number,key,value})=>{const el=document.querySelector(`.annotation-region[data-group-id="region-${number}"] > rect`);return el&&Math.abs(+el.getAttribute(key)-value)<2&&!document.querySelector('#editorApp').inert;},{number,key,value});}
  async function selectThree(){await button('Select').click();await click(20,600);await click(130,130);await click(390,230,true);await click(730,380,true);}
  await page.locator('#viewMode').selectOption('actual');
  await stage.evaluate(el=>{const c=document.querySelector('#annotationCanvas');el.scrollTop=parseFloat(c.style.top)+1500;});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  await drag(50,1800,250,1900);await page.locator('#regionList textarea').fill('Focus this distant mobile region.');
  await page.locator('#viewMode').selectOption('fit');
  const card=page.locator('#regionList .region-card').first();await card.click({position:{x:7,y:7}});
  await page.waitForFunction(()=>document.querySelector('#annotationCanvas').dataset.viewMode==='zoom'&&document.querySelector('#canvasStage').scrollTop>1000);
  const focused=await shape(1).boundingBox(),viewport=await stage.boundingBox();
  assert(focused.x>=viewport.x+25&&focused.x+focused.width<=viewport.x+viewport.width-25);
  assert(focused.y>=viewport.y+25&&focused.y+focused.height<=viewport.y+viewport.height-25);
  assert(Math.abs(focused.y+focused.height/2-viewport.y-viewport.height/2)<3);
  pass('Clicking the distant side-panel card fits and centers its whole box in a tall scrolled screenshot');

  await page.getByRole('tab',{name:'Screenshot 2',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width===1000);
  for(const [x,y,w,h] of [[100,100,100,60],[350,200,120,80],[700,350,80,70]]){await button('Box').click();await drag(x,y,x+w,y+h);await page.locator('#regionList textarea').last().fill('Align this layout region.');}
  const original=await Promise.all([2,3,4].map(rect));
  await selectThree();await openAlignment();await button('Align left').click();
  let aligned=await Promise.all([2,3,4].map(rect));for(const [index,r] of aligned.entries()){near(r.x,100);near(r.width,original[index].width);near(r.height,original[index].height);}
  await closeAlignment();await history('Undo',3,'x',350);await history('Redo',3,'x',100);await history('Undo',3,'x',350);
  await selectThree();await openAlignment();await button('Distribute horizontally').click();await closeAlignment();
  aligned=await Promise.all([2,3,4].map(rect));near(aligned[1].x,390);
  near(aligned[1].x-aligned[0].x-aligned[0].width,aligned[2].x-aligned[1].x-aligned[1].width,'equal gaps');
  for(const [index,r] of aligned.entries()){near(r.width,original[index].width);near(r.height,original[index].height);}
  await history('Undo',3,'x',350);await history('Redo',3,'x',390);await history('Undo',3,'x',350);
  pass('Multi-selection align/distribute, equal gaps and Undo/Redo preserve every original box size');

  await button('Select').click();await click(20,600);await click(130,130);
  await openAlignment();await page.getByRole('checkbox',{name:'Snap boxes to guides',exact:true}).check();await closeAlignment();
  await drag(130,130,278,160,false);assert(await page.locator('.alignment-guide').count()>0,'Moving near another edge should show an alignment guide');
  let moved=await rect(2);near(moved.x,250);near(moved.width,original[0].width);near(moved.height,original[0].height);await page.mouse.up();
  assert.equal(await page.locator('.alignment-guide').count(),0,'Guides should clear when the gesture is committed');
  await button('Box').click();await drag(480,50,698,118,false);assert(await page.locator('.alignment-guide').count()>0,'Drawing near another edge should show an alignment guide');await page.mouse.up();
  const drawn=await rect(5);near(drawn.x+drawn.width,700);
  await drag(drawn.x+drawn.width,drawn.y+drawn.height/2,778,drawn.y+drawn.height/2,false);assert(await page.locator('.alignment-guide').count()>0,'Resizing near another edge should show an alignment guide');await page.mouse.up();
  let resized=await rect(5);near(resized.x+resized.width,780);near(resized.height,drawn.height);
  await history('Undo',5,'width',drawn.width);await history('Redo',5,'width',resized.width);
  await openAlignment();await page.getByRole('checkbox',{name:'Snap boxes to guides',exact:true}).uncheck();await closeAlignment();
  await button('Box').click();await drag(50,500,695,600,false);assert.equal(await page.locator('.alignment-guide').count(),0);await page.mouse.up();
  const unsnapped=await rect(6);near(unsnapped.x+unsnapped.width,695);
  pass('Snapping works for move, draw and resize with transient guides; turning Snap off preserves the free endpoint');
  for(const field of await page.locator('#regionList textarea').all())if(!await field.inputValue())await field.fill('Additional layout region.');
  await page.screenshot({path:path.join(output,'navigation-and-alignment.png')});
  await button('Add to List').click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
  const saved=await page.evaluate(async id=>{const [note]=await(await import('../src/db.js')).listNotes(id);return{shapes:note.annotations,comments:note.comments};},listId);
  assert.equal(saved.shapes.length,6);assert.equal(saved.comments.length,6);
  near(saved.shapes[0].x,50);near(saved.shapes[0].y,1800);near(saved.shapes[0].width,200);near(saved.shapes[0].height,100);
  for(const [index,r]of original.entries()){near(saved.shapes[index+1].width,r.width);near(saved.shapes[index+1].height,r.height);}
  near(saved.shapes[4].width,resized.width);near(saved.shapes[5].x+saved.shapes[5].width,695);
  assert(saved.shapes.every(shape=>!shape.guides));assert.deepEqual(errors,[]);pass('Saved screenshot identities, source geometry and final sizing remain accurate with no guide data');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,saved},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-navigation-alignment-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
