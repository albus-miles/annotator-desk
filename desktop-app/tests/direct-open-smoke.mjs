import { launchEditorTest } from './editor-harness.mjs';
import { mkdtemp, mkdir, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const root=path.resolve('.'),sandbox=await mkdtemp(path.join(tmpdir(),'annotator-direct-open-'));
const profile=path.join(sandbox,'profile'),fixtures=path.join(sandbox,'Images with spaces'),output=path.resolve('output/direct-open');
await mkdir(fixtures);await mkdir(output,{recursive:true});let browser;const checks=[];
async function receipt(file) {
  for(let i=0;i<300;i++){try{return JSON.parse(await readFile(file,'utf8'));}catch{}await new Promise(resolve=>setTimeout(resolve,50));}
  throw new Error('No completed direct-open receipt: '+file);
}
try {
  for(const name of ['10-tenth.png','02-second.png','01-first.png'])await cp(path.join(root,'icons/icon-128.png'),path.join(fixtures,name));
  await writeFile(path.join(fixtures,'README.txt'),'Not an image');await writeFile(path.join(fixtures,'manifest.json'),'{}');
  const coldReceipt=path.join(sandbox,'cold.json');
  browser=await launchEditorTest(profile,{viewport:{width:1440,height:960},launchArgs:['--open',fixtures,'--receipt',coldReceipt]});
  browser.setDefaultTimeout(15000);
  const cold=await receipt(coldReceipt);assert.equal(cold.status,'opened');assert.equal(cold.screenshotCount,3);
  assert.deepEqual(cold.screenshots.map(shot=>shot.name),['01-first.png','02-second.png','10-tenth.png']);
  assert(cold.screenshots.every(shot=>shot.width===128&&shot.height===128));
  const first=browser.pages().find(page=>page.url().includes(`capture=${cold.captureId}`));assert(first);assert.equal(await first.locator('[role="tab"]').count(),3);
  const capture=await first.evaluate(async id=>{const capture=await(await import('../src/db.js')).getCapture(id);return{count:capture.initialScreenshots.length,names:capture.initialScreenshots.map(s=>s.name),sizes:await Promise.all(capture.initialScreenshots.map(async s=>{const bitmap=await createImageBitmap(s.originalBlob);return[bitmap.width,bitmap.height];}))};},cold.captureId);
  assert.equal(capture.count,3);assert.deepEqual(capture.sizes,[[128,128],[128,128],[128,128]]);
  await first.locator('#generalComment').fill('Preserve this unfinished annotation.');
  checks.push('Cold CLI folder launch opens one named multi-image capture in natural order, ignoring nonimages and preserving original resolution');
  const executable=await browser.evaluateMain(()=>process.execPath);
  await browser.evaluateMain(({app})=>{app.fixtureLaunchArgs=[];app.on('second-instance',(_event,args)=>app.fixtureLaunchArgs.push(args));});
  const env={...process.env,ANNOTATOR_TEST:'1',ANNOTATOR_TEST_PROFILE:profile,ANNOTATOR_TEST_OUTPUT:path.join(profile,'downloads')};delete env.ELECTRON_RUN_AS_NODE;
  async function launch(args) {
    const prefix=process.env.ANNOTATOR_INSTALLED_TEST==='1'?[]:[root];
    await new Promise((resolve,reject)=>{const child=spawn(executable,[...prefix,...args],{env,windowsHide:true,stdio:'ignore'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error('Second instance exited '+code)));});
  }
  const warmReceipt=path.join(sandbox,'warm.json');
  await launch(['--open',path.join(fixtures,'10-tenth.png'),path.join(fixtures,'01-first.png'),'--receipt',warmReceipt]);
  const warm=await receipt(warmReceipt);assert.equal(warm.status,'opened');assert.notEqual(warm.captureId,cold.captureId);
  assert.deepEqual(warm.screenshots.map(shot=>shot.name),['10-tenth.png','01-first.png']);
  assert.equal(await first.locator('#generalComment').inputValue(),'Preserve this unfinished annotation.');
  assert.equal(browser.pages().filter(page=>page.url().includes('/editor.html')).length,2);
  const second=browser.pages().find(page=>page.url().includes(`capture=${warm.captureId}`));assert.equal(await second.locator('[role="tab"]').count(),2);
  checks.push('Real single-instance process handoff preserves explicit file order and leaves the existing unsaved editor intact');
  const denied=await first.evaluate(()=>window.desktop.claimOpenFiles('unowned').then(()=>false,error=>error.message));assert.match(denied,/cannot perform/);
  const badReceipt=path.join(sandbox,'bad.json');await launch(['--open',path.join(fixtures,'missing.png'),'--receipt',badReceipt]);
  assert.equal((await receipt(badReceipt)).status,'error');assert.equal(browser.pages().filter(page=>page.url().includes('/editor.html')).length,2);
  const corrupt=path.join(sandbox,'corrupt.png'),corruptReceipt=path.join(sandbox,'corrupt.json');await writeFile(corrupt,'not a PNG');
  await launch(['--open',corrupt,'--receipt',corruptReceipt]);assert.equal((await receipt(corruptReceipt)).status,'error');
  assert.equal(browser.pages().filter(page=>page.url().includes('/editor.html')).length,2);
  checks.push('Import IPC rejects other pages, and missing inputs return error receipts without altering existing editors');
  await first.waitForFunction(async id => (await (await import('../src/editor-drafts.js')).getEditorDraft(id))?.generalComment === 'Preserve this unfinished annotation.', cold.captureId);
  const preserved = await first.evaluate(async () => {
    const db = await import('../src/db.js');
    const list = await db.createSession('Unrelated saved list');
    await db.saveNote({id:'note-replacement-fixture',sessionId:list.id,generalComment:'Keep this saved note',originalBlob:new Blob(['fixture'])});
    await db.setSetting('replacement-fixture','keep setting');
    await db.saveCapture({id:'capture-orphan-fixture',pageTitle:'Earlier unsaved review'});
    return {listId:list.id};
  });
  const original = await readFile(path.join(fixtures,'01-first.png'));
  const exported = path.join(sandbox,'existing-export.zip'); await writeFile(exported,'keep exported ZIP');
  const invalidReplace=path.join(sandbox,'invalid-replace.json');
  await launch(['--open',corrupt,'--replace-current','--receipt',invalidReplace]);
  assert.equal((await receipt(invalidReplace)).status,'error');
  assert.equal(browser.pages().filter(page=>page.url().includes('/editor.html')).length,2);
  assert.equal(await first.locator('#generalComment').inputValue(),'Preserve this unfinished annotation.');
  await first.evaluate(()=>document.querySelector('dialog').showModal());
  const busyReplace=path.join(sandbox,'busy-replace.json');
  await launch(['--open',fixtures,'--replace-current','--receipt',busyReplace]);
  const busy=await receipt(busyReplace);assert.equal(busy.status,'error');assert.match(busy.error,/Finish the current editor operation/);
  assert.equal(busy.replacementCleanupStarted,undefined);
  assert.equal(await browser.evaluateMain(({BrowserWindow})=>BrowserWindow.getAllWindows().filter(win=>win.webContents.getURL().includes('/editor.html')).length),2);
  await first.evaluate(()=>document.querySelector('dialog[open]').close());
  assert.equal(await first.locator('#generalComment').inputValue(),'Preserve this unfinished annotation.');
  assert.equal(await first.locator('#editorApp').evaluate(node=>node.inert),false);
  const replacementReceipt=path.join(sandbox,'replacement.json');
  await launch(['--open',fixtures,'--replace-current','--receipt',replacementReceipt]);
  const replacement=await receipt(replacementReceipt);
  assert.equal(replacement.status,'replaced'); assert.equal(replacement.screenshotCount,3);
  assert.equal(replacement.replacement.closedEditorCount,2); assert.equal(replacement.replacement.remainingEditorCount,1);
  assert.deepEqual(new Set(replacement.replacement.closedEditors.map(item=>item.captureId)),new Set([cold.captureId,warm.captureId]));
  for(const id of [cold.captureId,warm.captureId,'capture-orphan-fixture']) assert(replacement.replacement.removedCaptureIds.includes(id));
  assert(replacement.replacement.removedDraftIds.includes(cold.captureId));
  await Promise.all([first,second].map(page=>page.isClosed()?Promise.resolve():page.waitForEvent('close')));
  assert(first.isClosed());assert(second.isClosed());
  const current=browser.pages().find(page=>page.url().includes(`capture=${replacement.captureId}`));assert(current);
  assert.equal(await current.locator('[role="tab"]').count(),3); assert.equal(await current.locator('#generalComment').inputValue(),'');
  const stored = await current.evaluate(async ({keepId,listId,oldId}) => {
    const db=await import('../src/db.js'), drafts=await import('../src/editor-drafts.js');
    return {oldCapture:!!await db.getCapture(oldId),oldDraft:!!await drafts.getEditorDraft(oldId),
      newCount:(await db.getCapture(keepId)).initialScreenshots.length,
      list:(await db.getSession(listId)).name,note:(await db.getNote('note-replacement-fixture')).generalComment,
      setting:await db.getSetting('replacement-fixture')};
  },{keepId:replacement.captureId,listId:preserved.listId,oldId:cold.captureId});
  assert.deepEqual(stored,{oldCapture:false,oldDraft:false,newCount:3,list:'Unrelated saved list',note:'Keep this saved note',setting:'keep setting'});
  assert.deepEqual(await readFile(path.join(fixtures,'01-first.png')),original);assert.equal(await readFile(exported,'utf8'),'keep exported ZIP');
  const spoof=await current.evaluate(()=>window.desktop.replaceReviewResult('unowned',{}).then(()=>false,error=>error.message));assert.match(spoof,/unavailable/);
  checks.push('Replacement validates before discarding, closes both old editors without dialogs, clears unsaved captures/drafts including prior-session recovery, preserves saved lists/settings/source files/ZIPs and confirms the sole incoming editor');
  await browser.close();browser=null;
  const restartReceipt=path.join(sandbox,'restart.json');
  browser=await launchEditorTest(profile,{launchArgs:['--open',fixtures,'--replace-current','--receipt',restartReceipt]});
  const restarted=await receipt(restartReceipt);assert.equal(restarted.status,'replaced');assert.equal(restarted.replacement.closedEditorCount,0);
  assert(restarted.replacement.removedCaptureIds.includes(replacement.captureId));assert.equal(restarted.replacement.remainingEditorCount,1);
  checks.push('Cold replacement clears the previous session recovery without requiring old windows or direct profile edits');
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,cold,warm,replacement,restarted},null,2));console.log(JSON.stringify({passed:checks.length,checks}));
} catch(error) {
  if(browser)console.error(JSON.stringify({launches:await browser.evaluateMain(({app})=>app.fixtureLaunchArgs),pages:browser.pages().map(page=>page.url())}));
  throw error;
} finally {
  if(browser)await browser.close();
  if(!path.basename(sandbox).startsWith('annotator-direct-open-'))throw new Error('Invalid fixture');
  await rm(sandbox,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
