import { chromium } from 'playwright';
import { mkdir,mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve('.'),output=path.resolve('output/playwright/review-evidence-export');await mkdir(output,{recursive:true});
const profile=await mkdtemp(path.join(tmpdir(),'annotator-review-evidence-'));
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:1100},args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
browser.setDefaultTimeout(15000);let page;const errors=[],checks=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
 let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');const origin=`chrome-extension://${new URL(worker.url()).host}`;
 page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`${origin}/pages/queue.html`);
 const listId=await page.evaluate(async()=>{
  const db=await import('../src/db.js'),list=await db.createSession('Portable review evidence'),c=document.createElement('canvas');c.width=1000;c.height=650;const ctx=c.getContext('2d');ctx.fillStyle='#eef3ff';ctx.fillRect(0,0,c.width,c.height);const blob=await new Promise(resolve=>c.toBlob(resolve));
  const shot={id:'review-source',originalBlob:blob,width:1000,height:650,pageTitle:'Original page',url:'https://example.com/review',capturedAt:new Date().toISOString()};
  await db.saveCapture({...shot,id:'review-evidence-capture',sessionId:list.id,initialScreenshots:[shot]});return list.id;
 });
 await page.goto(`${origin}/pages/editor.html?capture=review-evidence-capture`);await page.locator('#canvasLoading').waitFor({state:'hidden'});
 const box=await page.locator('#annotationCanvas').boundingBox();await page.mouse.move(box.x+100/1000*box.width,box.y+100/650*box.height);await page.mouse.down();await page.mouse.move(box.x+340/1000*box.width,box.y+220/650*box.height,{steps:4});await page.mouse.up();
 await page.locator('#regionList textarea').fill('Make this larger.');await page.waitForFunction(()=>document.querySelector('#draftStatus').textContent==='Draft saved');
 await page.evaluate(async()=>{
  const drafts=await import('../src/editor-drafts.js'),design=await import('../src/design-sessions.js'),draft=await drafts.getEditorDraft('review-evidence-capture');
  const groupId=draft.state.shapes[0].groupId,item={groupId,number:1,type:'region',text:draft.state.comments[groupId],options:draft.state.regionOptions[groupId],boxes:draft.state.shapes,sourceImages:[{id:draft.state.screenshots[0].id,width:1000,height:650}]};
  const c=document.createElement('canvas');c.width=640;c.height=480;const ctx=c.getContext('2d');ctx.fillStyle='rgb(232,124,60)';ctx.fillRect(0,0,c.width,c.height);const blob=await new Promise(resolve=>c.toBlob(resolve));
  const evidence={id:'review-upload-portable',name:'Actual updated page',pageTitle:'Actual updated page',width:640,height:480,baseBlob:blob,originalBlob:blob,reviewUpload:true,imageRole:'updated',capturedAt:new Date().toISOString()};
  await design.saveDesignSession({id:'review-review-evidence-capture',kind:'review',captureId:'review-evidence-capture',editorTabId:(await chrome.tabs.getCurrent()).id,
   screenshots:[draft.state.screenshots[0],evidence],items:[item],originalId:draft.state.screenshots[0].id,updatedId:evidence.id,mode:'side',slider:50,
   decisions:{[groupId]:{status:'done',note:'Manually checked.',manual:true,fingerprint:design.reviewItemFingerprint(item),originalScreenshotId:draft.state.screenshots[0].id,updatedScreenshotId:evidence.id,evidenceRole:'updated',reviewedAt:new Date().toISOString()}}});
 });
 await page.getByRole('button',{name:'Add to List',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await page.locator('#nextActionOverlay').waitFor();
 const first=await page.evaluate(async id=>{
  const db=await import('../src/db.js'),exporter=await import('../src/export.js'),importer=await import('../src/import-archive.js'),[note]=await db.listNotes(id),list=await db.getSession(id),archive=await exporter.buildListArchive(list,[note]);
  const zip=await importer.readAnnotatorZip(archive.blob),manifest=JSON.parse(new TextDecoder().decode(await zip.read('manifest.json')));
  const markdown=new TextDecoder().decode(await zip.read('annotations.md'));if(!markdown.includes('Manual implementation review')||!markdown.includes('**done**')||!markdown.includes('reviews/'))throw new Error('Readable review report/evidence links missing from annotations.md');
  const decision=Object.values(manifest.items[0].review||{})[0],evidence=manifest.items[0].reviewEvidence?.find(shot=>shot.id===decision?.updatedScreenshotId);if(!evidence)throw new Error('Uploaded review evidence is missing from the manifest.');
  const bitmap=await createImageBitmap(new Blob([await zip.read(evidence.path)],{type:'image/png'})),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
  const parsed=await importer.parseAnnotatorArchive(archive.blob),imported=await importer.importAnnotatorArchive(archive.blob,{filename:'portable-review.zip'});
  return{note:{review:note.review,evidence:note.reviewEvidence?.map(shot=>({id:shot.id,width:shot.width,height:shot.height})),screenshotIds:note.screenshots.map(shot=>shot.id)},manifest,
   pixels:{size:[c.width,c.height],color:[...ctx.getImageData(20,20,1,1).data].slice(0,3)},parsed:{reviews:parsed.importedReviews,evidence:parsed.importedReviewEvidence?.map(shot=>({id:shot.id,width:shot.width,height:shot.height})),shotIds:parsed.state.screenshots.map(shot=>shot.id),groupIds:parsed.state.shapes.map(shape=>shape.groupId)},imported};
 },listId);
 const originalDecision=Object.values(first.note.review)[0];assert.equal(originalDecision.status,'done');assert(first.note.evidence.some(shot=>shot.id===originalDecision.updatedScreenshotId&&shot.width===640&&shot.height===480));
 assert.equal(first.note.evidence.length,2);assert(first.note.evidence.every(shot=>!first.note.screenshotIds.includes(shot.id)));assert.equal(first.manifest.items[0].reviewEvidence.length,2);
 assert(first.manifest.items[0].reviewEvidence.every(shot=>/^reviews\/.+\.png$/.test(shot.path)));assert.deepEqual(first.pixels,{size:[640,480],color:[232,124,60]});
 pass('Saved note and real ZIP retain the actual uploaded review evidence image, dimensions and pixels');
 assert.equal(first.parsed.reviews.length,1);assert.equal(first.parsed.evidence.length,2);const history=first.parsed.reviews[0].review,decision=Object.values(history)[0];
 assert.equal(decision.status,'done');assert(!first.parsed.shotIds.includes(decision.originalScreenshotId));assert(first.parsed.evidence.some(shot=>shot.id===decision.originalScreenshotId&&shot.width===1000&&shot.height===650));assert(first.parsed.evidence.some(shot=>shot.id===decision.updatedScreenshotId&&shot.width===640&&shot.height===480));assert(first.parsed.groupIds.includes(Object.keys(history)[0]));
 assert.notEqual(decision.updatedScreenshotId,'review-upload-portable');assert.notEqual(decision.originalScreenshotId,'review-source');
 pass('Reopening remaps main/evidence screenshot IDs and historical group references consistently');
 const reopened=await browser.newPage();reopened.on('pageerror',error=>errors.push(error.message));await reopened.goto(`${origin}/pages/editor.html?capture=${first.imported.captureId}`);await reopened.locator('#canvasLoading').waitFor({state:'hidden'});
 await reopened.locator('#regionList textarea').fill('Revised after reopening.');
 await reopened.getByRole('button',{name:'Crop',exact:true}).click();
 const cropBox=await reopened.locator('#annotationCanvas').boundingBox(),cropPoint=(x,y)=>[cropBox.x+x/1000*cropBox.width,cropBox.y+y/650*cropBox.height];
 await reopened.mouse.move(...cropPoint(50,50));await reopened.mouse.down();await reopened.mouse.move(...cropPoint(850,550),{steps:4});await reopened.mouse.up();await reopened.getByRole('button',{name:'Apply crop',exact:true}).click();
 await reopened.waitForFunction(()=>!document.querySelector('#editorApp').inert&&document.querySelector('#annotationCanvas').width<1000);
 await reopened.getByRole('button',{name:'Add to List',exact:true}).click();await reopened.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();await reopened.locator('#nextActionOverlay').waitFor();
 const second=await reopened.evaluate(async id=>{
  const db=await import('../src/db.js'),exporter=await import('../src/export.js'),importer=await import('../src/import-archive.js'),[note]=await db.listNotes(id),list=await db.getSession(id),archive=await exporter.buildListArchive(list,[note]),parsed=await importer.parseAnnotatorArchive(archive.blob);
  const historic=Object.values(parsed.importedReviews[0].review)[0],evidence=parsed.importedReviewEvidence?.find(shot=>shot.id===historic.updatedScreenshotId);let pixels=null;
  if(evidence){const bitmap=await createImageBitmap(evidence.baseBlob||evidence.originalBlob),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();pixels=[...ctx.getImageData(20,20,1,1).data].slice(0,3);}
  return{currentReview:note.review,text:note.comments[0].text,history:parsed.importedReviews,evidence:parsed.importedReviewEvidence?.map(shot=>({id:shot.id,width:shot.width,height:shot.height})),shotIds:parsed.state.screenshots.map(shot=>shot.id),shotSizes:parsed.state.screenshots.map(shot=>[shot.width,shot.height]),pixels};
 },first.imported.listId);
 assert(!second.currentReview||Object.values(second.currentReview).every(decision=>decision.status==='pending'));
 assert.equal(second.text,'Revised after reopening.');assert.equal(second.history.length,1);assert.equal(second.evidence.length,2);assert.deepEqual(second.pixels,[232,124,60]);
 const secondDecision=Object.values(second.history[0].review)[0];assert.equal(secondDecision.status,'done');assert(second.evidence.some(shot=>shot.id===secondDecision.updatedScreenshotId&&shot.width===640&&shot.height===480));
 assert(second.shotSizes[0][0]<1000&&second.shotSizes[0][1]<650);
 const originalEvidence=second.evidence.find(shot=>shot.id===secondDecision.originalScreenshotId);assert(originalEvidence&&originalEvidence.width===1000&&originalEvidence.height===650,'The historical original review image must stay uncropped after editing the reopened main image');
 assert.deepEqual(errors,[]);pass('Revised re-export preserves portable historical evidence without treating old Done decisions as a fresh review');
 await writeFile(path.join(output,'results.json'),JSON.stringify({checks,first,second},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
finally{await browser.close();if(!profile.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(profile).startsWith('annotator-review-evidence-'))throw new Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
