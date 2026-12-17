import {workspace} from './workspace-harness.mjs';
import assert from 'node:assert/strict';
const native=process.argv.includes('--desktop');
const run=await workspace({desktop:native,label:'working-copy'});
const {seed,page,editor,errors}=run;
try{
  const {id,listId}=await seed({count:0});
  const info=await page.evaluate(async({id,listId})=>{
    const db=await import('../src/db.js');
    const {openWorkingCopy}=await import('../src/working-copy.js');
    const {getEditorDraft}=await import('../src/editor-drafts.js');
    const source=(await db.getCapture(id)).initialScreenshots;
    const c=document.createElement('canvas');c.width=640;c.height=360;c.getContext('2d').drawImage(await createImageBitmap(source[0].originalBlob),0,0);
    const crop=await new Promise(r=>c.toBlob(r));
    const [a,b]=source;
    a.croppedBaseBlob=crop; a.width=640;a.height=360;
    const shapes=[
      {type:'region',x:15,y:35,width:220,height:100,groupId:'region-6',screenshotId:a.id,treatment:'outline',moveRole:'source'},
      {type:'region',x:120,y:235,width:220,height:100,groupId:'region-6',screenshotId:b.id,treatment:'outline',moveRole:'destination',boxConstraints:{sizeLocked:true}},
      {type:'region',x:15,y:180,width:70,height:50,groupId:'region-8',screenshotId:a.id,treatment:'outline',action:'navigate'},
      {type:'region',x:260,y:70,width:200,height:70,groupId:'region-9',screenshotId:a.id,treatment:'outline'},
      {type:'region',x:260,y:70,width:200,height:70,groupId:'region-10',screenshotId:b.id,treatment:'outline'}
    ];
    const comments=[
      {groupId:'region-6',type:'move',number:1,text:'Move the header',move:{source:shapes[0],destination:shapes[1]},options:{changeId:'one',grid:{columns:2,rows:1}}},
      {groupId:'region-8',type:'navigate',number:2,text:'Open orders',options:{changeId:'two',destinationScreenshotId:b.id}},
      ...[9,10].map(n=>({groupId:'region-'+n,type:'region',number:n-6,text:'Unify title styles',options:{changeId:'shared'}}))];
    const note=await db.saveNote({sessionId:listId,originalBlob:a.originalBlob,annotatedBlob:crop,capturedAt:a.capturedAt,
      screenshots:source,comment:'Quick copy',generalComment:'Align the heading.',comments,annotations:shapes,pageTitle:'Working copy test',
      reviewEvidence:[{...b,id:'rev-a'}],review:{'region-6':{status:'done',updatedScreenshotId:'rev-a'}}});
    const copyId=await openWorkingCopy(note),draft=await getEditorDraft(copyId);
    return {copyId,old:note.id,destination:draft.state.regionOptions['region-8'].destinationScreenshotId,target:draft.state.screenshots[1].id,first:draft.state.screenshots[0].id,previous:a.id,next:draft.state.nextGroupId};
  },{id,listId});
  assert.equal(info.target,info.destination);assert.notEqual(info.first,info.previous);assert.equal(info.next,11);
  await editor(info.copyId);
  assert.deepEqual(await page.locator('#annotationCanvas').evaluate(el=>[el.width,el.height]),[640,360]);
  assert.equal(await page.locator('#regionList .region-card').count(),3);
  await page.locator('#regionList textarea').first().fill('Adjusted title');
  await page.locator('#addToListButton').click();
  await page.locator('#addDialog button[type=submit]').click();
  await page.locator('#nextActionOverlay').waitFor();
  const metadata=await page.evaluate(async ({listId,id})=>{
    const db=await import('../src/db.js');
    const {buildListArchive}=await import('../src/export.js'), importer=await import('../src/import-archive.js');
    const [original,saved]=await db.listNotes(listId);
    const zipped=await buildListArchive(await db.getSession(listId),[saved]);
    const imported=await importer.parseAnnotatorArchive(zipped.blob);
    return {original:original.comments[0].text,originalCapture:!!(await db.getCapture(id)),text:saved.comments[0].text,
      general:saved.generalComment,locked:saved.annotations[1].boxConstraints.sizeLocked,
      links:saved.comments[2].options.changeId===saved.comments[3].options.changeId,grid:saved.comments[0].options.grid.columns,
      destination:saved.comments[1].options.destinationScreenshotId===saved.screenshots[1].id,evidence:imported.importedReviewEvidence.length,
      reviewed:imported.importedReviews[0].review['region-1'].status, shapes:imported.state.shapes.length,shots:imported.state.screenshots.length};
  },{listId,id});
  assert.deepEqual(metadata,{original:'Move the header',originalCapture:true,text:'Adjusted title',general:'Align the heading.',locked:true,links:true,grid:2,destination:true,evidence:1,reviewed:'done',shapes:5,shots:3});
  assert.deepEqual(errors,[]);
  console.log('PASS independent working copy, original and crop, linked cards, Move, locks, screen flow, review history, archive round trip');
}finally{await run.close();}
