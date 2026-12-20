import { workspace } from './workspace-harness.mjs';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const desktop=process.argv.includes('--desktop');
const run=await workspace({ desktop, label:'benchmark', source:process.env.ANNOTATOR_BENCH_SOURCE });
const {page,seed,editor}=run;
try {
  await seed({count:60,shotCount:2});
  await editor('desk');
  await page.locator('#regionList .region-card').last().waitFor();
  const outcome=await page.evaluate(async()=>{
    const $=s=>document.querySelector(s);
    const field=$('#regionList textarea');
    const initial=$('.annotation-region');
    const card=$('#regionList .region-card');
    const initialCount=document.getElementsByTagName('*').length;
    let decodes=0;
    const decode=window.createImageBitmap;
    window.createImageBitmap=(...args)=>{decodes++;return decode(...args);};
    const layout=()=>document.body.offsetHeight;
    const summary=values=>{
      values.sort((a,b)=>a-b);
      return {medianMs:+values[Math.floor(values.length/2)].toFixed(2),p90Ms:+values[Math.floor(values.length*.90)].toFixed(2)};
    };
    const measure=(n,operation)=>{
      const results=[];
      for(let i=0;i<n+2;i++){
        const start=performance.now();operation(i);layout();
        if(i>1)results.push(performance.now()-start);
      }
      return summary(results);
    };
    layout();
    const switchMode=measure(20,i=>$('[data-tool="'+(i%2?'select':'rectangle')+'"]').click());
    const focusNote=measure(20,i=>document.querySelectorAll('#regionList textarea')[i%3].focus({preventScroll:true}));
    const svgRetained=initial.isConnected;
    const edit=measure(20,i=>{
      const textarea=$('#regionList textarea');
      textarea.value='A revised instruction '+i;
      textarea.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const editAndSwitch=measure(12,i=>{
      const textarea=$('#regionList textarea');
      textarea.value='Adjust heading '+i;
      textarea.dispatchEvent(new Event('input',{bubbles:true}));
      $('[data-tool="'+(i%2?'select':'rectangle')+'"]').click();
    });
    const cardRetained=card.isConnected;
    const snap=()=>new Promise(r=>requestAnimationFrame(r));
    await snap();
    const historyTimes=[];
    for(let i=0;i<6;i++){
      if(i%2===0) { document.activeElement.blur(); $('#regionList textarea').focus({preventScroll:true}); }
      const target=i%2 ? '#undoButton' : '#deleteSelectedButton';
      if($(target).disabled)throw Error(target+' was disabled');
      const expected=i%2?60:59;
      const start=performance.now();
      $(target).click();
      while(document.querySelectorAll('#regionList .region-card').length!==expected){
        if(performance.now()-start>5000)throw Error('History did not settle');
        await new Promise(r=>setTimeout(r,1));
      }
      layout();historyTimes.push(performance.now()-start);
    }
    return {itemCount:document.querySelectorAll('#regionList .region-card').length,initialCount,switchMode,focusNote,edit,
      editAndSwitch,deleteAndUndo:summary(historyTimes),decodes,cardRetained,svgRetained};
  });
  assert.equal(outcome.itemCount,60);assert.deepEqual(run.errors,[]);
  if(!process.env.ANNOTATOR_BENCH_SOURCE){
    assert.equal(outcome.decodes,0,'No image decoding on geometry-only history changes');
    assert(outcome.svgRetained&&outcome.cardRetained,'Unchanged nodes should survive mode and text edits');
  }
  if (!process.env.ANNOTATOR_BENCH_SOURCE) {
    const last = page.locator('#regionList .region-card').last();
    await last.scrollIntoViewIfNeeded();
    await last.locator('.quick-instructions summary').click();
    const menu = last.locator('.quick-instruction-actions');
    await menu.waitFor({state:'visible'});
    await page.waitForFunction(() => {
      const bounds = document.querySelector('.panel-scroll').getBoundingClientRect();
      const popup = document.querySelector('.quick-instructions[open] .quick-instruction-actions')?.getBoundingClientRect();
      return popup && popup.top >= bounds.top && popup.bottom <= bounds.bottom;
    });
    if (!desktop) {
      for (const width of [900,971,1024,1115,1280,1340,1440,1920]) {
        await page.setViewportSize({width,height:720});
        await page.locator('#panelGrip').press('End');
        const fits = await page.evaluate(()=>['.annotation-toolbar','.view-controls'].every(selector => {
          const parent = document.querySelector(selector);
          const rect = parent.getBoundingClientRect();
          return [...parent.children].every(child => {
            const bounds = child.getBoundingClientRect();
            return !bounds.width || (bounds.right <= rect.right+1 && bounds.left >= rect.left-1);
          });
        }));
        assert(fits, 'Controls must stay within the stage at maximum notes width at ' + width);
      }
    }
  }
  assert.deepEqual(run.errors,[]);
  const name=process.env.ANNOTATOR_BENCH_SOURCE?'before':'after';
  await writeFile(path.join(run.output,name+'.json'),JSON.stringify(outcome,null,2));
  console.log(JSON.stringify(outcome));
} finally {await run.close();}
