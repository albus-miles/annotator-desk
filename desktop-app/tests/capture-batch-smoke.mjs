import {launchEditorTest} from './editor-harness.mjs';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';

const dir=await mkdtemp(path.join(tmpdir(),'annotator-batch-'));
let app;
try {
  app=await launchEditorTest(path.join(dir,'profile'));
  app.setDefaultTimeout(20000);
  const home=app.pages().find(tab=>tab.url().endsWith('capture.html'));
  const errors=[];
  app.on('page', page=>page.on('pageerror',error=>errors.push(error.message)));
  await home.locator('#capture').waitFor({state:'attached'});
  await home.waitForFunction(()=>!document.querySelector('#capture').disabled);
  await home.keyboard.press('1');
  assert.equal(await home.locator('.monitor-tile').first().getAttribute('aria-pressed'),'true');
  await home.click('#timer');await home.click('[data-delay="10"]');
  await home.click('#capture');await home.keyboard.press('Escape');
  await home.getByText('Capture canceled.',{exact:true}).waitFor({state:'attached',timeout:2500});
  assert.equal(app.pages().length,1);
  const bytes=await home.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=400;c.height=225;
    c.getContext('2d').fillRect(0,0,130,110);
    return [...new Uint8Array(await (await new Promise(r=>c.toBlob(r))).arrayBuffer())];
  });
  const files=['First frame.png','Second frame.png'].map(name=>path.join(dir,name));
  for (const file of files) await writeFile(file,Buffer.from(bytes));
  await app.evaluateMain(({dialog},filePaths)=>{
    dialog.showOpenDialog=async(_win,config)=>{
      if(!config.properties.includes('multiSelections'))throw Error('Expected a batch picker');
      return {canceled:false,filePaths};
    };
  },files);
  async function editorCount(count) {
    const deadline = Date.now()+25000;
    while(Date.now()<deadline) {
      const editors=app.pages().filter(tab=>tab.url().includes('editor.html?'));
      if(editors.length===count){
        // Chrome creates an empty canvas while the module and capture are
        // still loading. The view scale is set on the first image layout.
        await Promise.all(editors.map(tab=>tab.locator('#annotationCanvas[data-view-scale]').waitFor({state:'visible'})));
        return editors;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('Expected '+count+' editors');
  }
  await home.click('#import');
  const [original]=await editorCount(1);
  assert.equal(await original.getByRole('tab').count(),2);
  await original.fill('#generalComment','Preserve this editor');
  await original.waitForFunction(()=>document.querySelector('#draftStatus').textContent==='Draft saved');
  await home.evaluate(bytes=>{
    const transfer=new DataTransfer();
    for(const name of ['Detail.png','Notes.png'])transfer.items.add(new File([new Uint8Array(bytes)],name,{type:'image/png'}));
    document.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  },bytes);
  const dropped=(await editorCount(2)).find(tab=>tab!==original);
  assert.equal(await dropped.getByRole('tab').count(),2);
  assert.equal(await dropped.getByRole('tab').last().getAttribute('aria-label'),'Screenshot 2 — Notes');
  assert.equal(await original.inputValue('#generalComment'),'Preserve this editor');
  for(const file of files)assert.deepEqual(await readFile(file),Buffer.from(bytes));
  assert.deepEqual(errors,[]);
  console.log('PASS display keyboard selection, immediate timer cancel, multi-image picker, file drop, prior editor and file preservation');
} finally {
  if(app)await app.close();
  if(path.dirname(dir)!==path.resolve(tmpdir())||!path.basename(dir).startsWith('annotator-batch-'))throw Error('Invalid fixture directory');
  await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
