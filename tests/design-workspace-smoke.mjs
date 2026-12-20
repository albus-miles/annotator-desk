import assert from 'node:assert/strict';
import path from 'node:path';
import {workspace} from './workspace-harness.mjs';

const desktop=process.argv.includes('--desktop');
const run=await workspace({desktop,label:'design-workspace'});
const {browser,page,seed,editor,errors,output}=run;
async function tool(name) {
  const pending = desktop ? browser.waitForWindow() : browser.waitForEvent('page');
  await page.click('#open'+name+'Button');
  const tab=await pending;
  tab.setDefaultTimeout(15000);
  tab.on('pageerror',e=>errors.push(e.message));
  await tab.waitForURL('**/pages/'+name.toLowerCase()+'.html?session=*');
  return tab;
}
const pixels=(tab,id)=>tab.locator(id).evaluate(image=>image.decode());
try {
  await seed();
  await editor('desk');
  const review=await tool('Review');
  await review.locator('.review-item').nth(3).waitFor();
  await review.selectOption('#stateFilter','pending');
  await review.getByLabel('Review status for item 1',{exact:true}).selectOption('done');
  assert.equal(await review.locator('.review-item:visible').count(),3);
  await review.selectOption('#stateFilter','done');
  assert.equal(await review.locator('.review-item:visible').count(),1);
  await review.selectOption('#stateFilter','all');
  await review.selectOption('#viewMode','slider');
  await pixels(review,'#sliderOriginal');
  await pixels(review,'#sliderUpdated');
  const slider=await review.locator('#overlayPanel').boundingBox();
  await review.mouse.move(slider.x+slider.width*.4,slider.y+40);
  await review.mouse.down();
  await review.mouse.move(slider.x+slider.width*.72,slider.y+66,{steps:5});
  await review.mouse.up();
  await review.waitForFunction(()=>document.querySelector('#status').textContent==='Review saved locally');
  assert.equal(await review.inputValue('#reveal'),'72');
  await review.screenshot({path:path.join(output,'review.png')});
  const data=await review.evaluate(async()=>{
    const session=await (await import('../src/design-sessions.js')).getDesignSession(new URL(location.href).searchParams.get('session'));
    return [session.slider,session.decisions['region-1'].status,session.items.length];
  });
  assert.deepEqual(data,[72,'done',4]);
  if(!desktop)await page.bringToFront();
  const mockup=await tool('Mockup');
  const canvas=mockup.locator('#mockupCanvas');
  await mockup.waitForFunction(()=>document.querySelector('#mockupCanvas').width===1440);
  const bounds=await canvas.boundingBox();
  await mockup.mouse.move(bounds.x+bounds.width*.80,bounds.y+bounds.height*.15);
  await mockup.mouse.down();
  await mockup.mouse.move(bounds.x+bounds.width*.965,bounds.y+bounds.height*.25,{steps:4});
  await mockup.mouse.up();
  await mockup.click('#lift');
  const getX=async()=>{
    await mockup.waitForFunction(()=>document.querySelector('#status').textContent==='Mockup saved locally');
    return mockup.evaluate(async()=>{
      const session=await (await import('../src/design-sessions.js')).getDesignSession(new URL(location.href).searchParams.get('session'));
      return session.state.pieces[0].x;
    });
  };
  const initial=await getX();
  await mockup.keyboard.press('Shift+ArrowLeft');
  assert.equal(await getX(),initial-10);
  await mockup.keyboard.press('Control+z');
  assert.equal(await getX(),initial);
  await mockup.keyboard.press('Control+Shift+z');
  assert.equal(await getX(),initial-10);
  await mockup.screenshot({path:path.join(output,'mockup.png')});
  assert.deepEqual(errors,[]);
  console.log('PASS manual review filter, direct reveal, mockup nudge and verified history');
} finally {await run.close();}
