import { _electron as electron } from 'playwright';
import { mkdir,mkdtemp,cp,writeFile,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL,fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const source=path.resolve('.'),output=path.resolve('output/playwright/native-design-endpoints');await mkdir(output,{recursive:true});
// A literal ~ always exercises the same Node/Chromium URL difference as a
// Windows CI TEMP path such as RUNNER~1, even where 8.3 aliases are disabled.
const sandbox=await mkdtemp(path.join(tmpdir(),'annotator-native-endpoints-')),fixture=path.join(sandbox,'app~native'),profile=path.join(sandbox,'profile'),downloads=path.join(sandbox,'downloads');
await mkdir(path.join(fixture,'pages'),{recursive:true});await mkdir(downloads,{recursive:true});
await cp(path.join(source,'desktop'),path.join(fixture,'desktop'),{recursive:true});await cp(path.join(source,'icons'),path.join(fixture,'icons'),{recursive:true});
await writeFile(path.join(fixture,'package.json'),JSON.stringify({name:'annotator-native-endpoint-fixture',version:'0.0.0',main:'desktop/main.cjs',type:'module'}));
const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\';script-src \'self\';object-src \'none\'"><title>Native endpoint fixture</title><script src="fixture.js"></script><body>Fixture</body>';
for(const page of ['capture','editor','queue','mockup','review'])await writeFile(path.join(fixture,'pages',page+'.html'),html);
await mkdir(path.join(fixture,'pages','nested'));await writeFile(path.join(fixture,'pages','nested','editor.html'),html.replace('fixture.js','../fixture.js'));
await writeFile(path.join(fixture,'pages','fixture.js'),`window.fixtureReady=true;window.refreshes=[];window.lastAppend=null;window.acceptAppends=true;
if(window.desktop){window.unsubscribeRefresh=window.desktop.onDesignReviewRefresh(message=>window.refreshes.push(message));
window.desktop.onAppendCapture(request=>{window.lastAppend=request;if(window.acceptAppends!==null)window.desktop.appendCaptureResult(request.requestId,window.acceptAppends).catch(error=>window.appendError=error.message);});}`);
const env={...process.env,ANNOTATOR_TEST:'1',ANNOTATOR_TEST_PROFILE:profile,ANNOTATOR_TEST_OUTPUT:downloads};delete env.ELECTRON_RUN_AS_NODE;
let app;const checks=[],errors=[];const pass=text=>{checks.push(text);console.log('PASS '+text);};
try{
 const mainSource=await readFile(path.join(source,'desktop/main.cjs'),'utf8'),startup=mainSource.split("const root = path.resolve(__dirname, '..');")[0],require=createRequire(import.meta.url);
 const productionProfile=path.join(sandbox,'production-appdata','Annotator Desk');
 function preflight(overrides={},packaged=false){
  const paths=[],messages=[],exitSignal={};let code=null;
  const stub={isPackaged:packaged,setName(){},setAppUserModelId(id){assert.equal(id,'app.annotatordesk.windows');},getPath:key=>{assert.equal(key,'appData');return path.dirname(productionProfile);},setPath:(...args)=>paths.push(args)};
  try{runInNewContext(startup,{require:name=>name==='electron'?{app:stub}:require(name),process:{env:{...env,...overrides},exit:value=>{code=value;throw exitSignal;}},console:{error:value=>messages.push(value)}});}catch(error){if(error!==exitSignal)throw error;}
  return{paths,messages,code};
 }
 for(const [overrides,packaged] of [
  [{},true],[{ANNOTATOR_TEST_PROFILE:''},false],[{ANNOTATOR_TEST_PROFILE:'relative-profile'},false],
  [{ANNOTATOR_TEST_OUTPUT:''},false],[{ANNOTATOR_TEST_OUTPUT:'relative-output'},false],
  [{ANNOTATOR_TEST_PROFILE:productionProfile+path.sep},false],[{ANNOTATOR_TEST_OUTPUT:productionProfile},false],
  [{ANNOTATOR_TEST_PROFILE:path.join(productionProfile,'nested-test')},false]
 ]){const result=preflight(overrides,packaged);assert.equal(result.code,2);assert.deepEqual(result.paths,[]);assert.match(result.messages[0],/Refusing unsafe Annotator test launch/);}
 if(process.platform==='win32'){const result=preflight({ANNOTATOR_TEST_PROFILE:productionProfile.toUpperCase()});assert.equal(result.code,2);assert.deepEqual(result.paths,[]);}
 const safe=preflight();assert.equal(safe.code,null);assert.deepEqual(safe.paths,[['userData',profile]]);
 const normal=preflight({ANNOTATOR_TEST:undefined},true);assert.equal(normal.code,null);assert.deepEqual(normal.paths,[['userData',productionProfile]]);
 pass('Test startup fails closed before selecting a profile for packaged, missing/relative or production-profile paths; normal startup is unchanged');
 const expectedPages=pathToFileURL(path.join(fixture,'pages')+path.sep).href;
 const trust=runInNewContext(mainSource.slice(mainSource.indexOf('function trusted(url) {'),mainSource.indexOf('\nfunction pageOf(win)'))+';trusted',{URL,path,pathToFileURL,fileURLToPath,pagesRoot:expectedPages,allowedPages:new Set(['capture.html','editor.html','queue.html','mockup.html','review.html'])});
 const expectedEditor=new URL('editor.html',expectedPages).href;
 assert(trust(expectedEditor));assert(trust(expectedEditor.replace(/%7E/gi,'~')+'?capture=fixture#selection'));assert(trust(expectedEditor.replace('/editor.html','/%65ditor.html')));
 for(const url of [new URL('nested/editor.html',expectedPages).href,new URL('../editor.html',expectedPages).href,expectedEditor.replace('file:///','file://foreign.invalid/'),expectedEditor.replace('/editor.html','/%2Feditor.html'),expectedEditor.replace('/editor.html','/%5Ceditor.html'),'about:blank','https://example.invalid/editor.html'])assert.equal(trust(url),false,url);
 app=await electron.launch({executablePath:path.join(source,'node_modules/electron/dist/electron.exe'),args:[fixture,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling'],env});
 app.on('window',page=>{page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));});
 assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);assert(await app.evaluate(({app})=>!!app.annotatorTestClipboard));
 const home=await app.firstWindow();await home.waitForFunction(()=>window.fixtureReady);const homeId=await home.evaluate(()=>window.desktop.currentWindowId());
 assert(home.url().includes('/app~native/pages/capture.html'));assert(pathToFileURL(path.join(fixture,'pages/capture.html')).href.includes('/app%7Enative/'));
 const pendingQueue=app.waitForEvent('window');await home.evaluate(()=>window.desktop.openLists());const queuePage=await pendingQueue;await queuePage.waitForFunction(()=>window.fixtureReady);
 async function pageFor(id){for(let i=0;i<100;i++){for(const page of app.windows()){if(await page.evaluate(()=>window.desktop?.currentWindowId()).catch(()=>null)===id){await page.waitForFunction(()=>window.fixtureReady);return page;}}await new Promise(resolve=>setTimeout(resolve,30));}throw new Error('Native fixture window unavailable');}
 const editorRef=await queuePage.evaluate(()=>window.desktop.openEditorFresh('capture-fixture-main'));let editor=await pageFor(editorRef.id);
 assert.equal((await queuePage.evaluate(()=>window.desktop.openEditorFresh('capture-fixture-main'))).id,editorRef.id);
 assert.equal((await queuePage.evaluate(()=>window.desktop.findEditor('capture-fixture-main'))).id,editorRef.id);
 assert.equal(await queuePage.evaluate(()=>window.desktop.findEditor('capture-not-open')),null);
 const [a,b]=await editor.evaluate(()=>Promise.all([window.desktop.openDesign('mockup','mockup-fixture-main'),window.desktop.openDesign('mockup','mockup-fixture-main')]));
 assert.deepEqual(a,b);const mockup=await pageFor(a.tabId);assert.equal((await editor.evaluate(()=>window.desktop.findDesign('mockup','mockup-fixture-main'))).id,a.tabId);
 assert.equal((await editor.evaluate(()=>window.desktop.openDesign('mockup','mockup-fixture-main'))).tabId,a.tabId);
 assert.equal((await mockup.evaluate(id=>window.desktop.focusWindow(id),editorRef.id)).id,editorRef.id);
 const reviewRef=await editor.evaluate(()=>window.desktop.openDesign('review','review-fixture-main')),otherReviewRef=await editor.evaluate(()=>window.desktop.openDesign('review','review-fixture-other'));
 const review=await pageFor(reviewRef.tabId),otherReview=await pageFor(otherReviewRef.tabId);
 assert.deepEqual(await editor.evaluate(()=>window.desktop.refreshDesignReview('review-fixture-main')),{notified:1});await review.waitForFunction(()=>window.refreshes.length===1);
 assert.equal(await otherReview.evaluate(()=>window.refreshes.length),0);await review.evaluate(()=>window.unsubscribeRefresh());await editor.evaluate(()=>window.desktop.refreshDesignReview('review-fixture-main'));assert.equal(await review.evaluate(()=>window.refreshes.length),1);
 assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(win=>!win.isVisible())));
 pass('Equivalent literal/encoded ~ file URLs preserve exact trusted editor/design reuse, current IDs and scoped refresh without visible/focused test windows');

 const rejected=async(page,operation,args,pattern)=>{const message=await page.evaluate(async({operation,args})=>{try{if(operation==='downloadDesign'&&Array.isArray(args[0]))args[0]=new Uint8Array(args[0]).buffer;await window.desktop[operation](...args);return null;}catch(error){return error.message;}},{operation,args});assert.match(message||'',pattern);};
 await rejected(home,'openDesign',['mockup','mockup-fixture-denied'],/page cannot|Untrusted/i);
 await rejected(editor,'downloadDesign',[[1],'bad.png'],/page cannot/i);
 await rejected(review,'appendToEditor',[{editorCaptureId:'capture-fixture-main',editorTabId:1,captureId:'capture-other'}],/page cannot/i);
 await rejected(editor,'openDesign',['unknown','mockup-fixture-main'],/Invalid design/);
 await rejected(editor,'openDesign',['mockup','review-fixture-main'],/Invalid design/);
 await rejected(queuePage,'openEditorFresh',['../capture'],/Invalid capture/);
 await rejected(editor,'focusWindow',[999999],/unavailable/);
 const pendingUntrusted=app.waitForEvent('window');
 const untrustedRef=await app.evaluate(async({BrowserWindow},fixture)=>{
  const path=process.mainModule.require('node:path'),w=new BrowserWindow({show:false,webPreferences:{preload:path.join(fixture,'desktop/preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});await w.loadURL('about:blank');return w.id;
 },fixture);const untrusted=await pendingUntrusted;await untrusted.waitForURL('about:blank');
 const denied=await untrusted.evaluate(async()=>{try{await window.desktop.currentWindowId();return null;}catch(error){return error.message;}});assert.match(denied,/Untrusted/);
 await rejected(editor,'focusWindow',[untrustedRef],/unavailable/);
 await untrusted.goto(pathToFileURL(path.join(fixture,'pages/nested/editor.html')).href);
 assert.match(await untrusted.evaluate(async()=>{try{await window.desktop.currentWindowId();return null;}catch(error){return error.message;}}),/Untrusted/);
 await queuePage.evaluate(url=>{const frame=document.createElement('iframe');frame.id='untrustedChild';frame.src=url;document.body.append(frame);},pathToFileURL(path.join(fixture,'pages/editor.html')).href+'?capture=child-fixture');
 const childHandle=await queuePage.locator('#untrustedChild').elementHandle(),child=await childHandle.contentFrame();await child.waitForLoadState();
 const childResult=await child.evaluate(async()=>{if(!window.desktop)return{bridge:false};try{return{bridge:true,value:await window.desktop.currentWindowId()};}catch(error){return{bridge:true,error:error.message};}});
 assert(!childResult.bridge||/Untrusted/.test(childResult.error||''));
 pass('Wrong pages, unknown/unsafe IDs, untrusted origins and nested lookalike pages cannot invoke privileged routes');

 const request={editorCaptureId:'capture-fixture-main',editorTabId:editorRef.id,captureId:'capture-fixture-added'};
 assert.deepEqual(await mockup.evaluate(request=>window.desktop.appendToEditor(request),request),{accepted:true});
 assert.equal((await editor.evaluate(()=>window.lastAppend)).captureId,request.captureId);
 assert.deepEqual(await mockup.evaluate(request=>window.desktop.appendToEditor({...request,editorCaptureId:'capture-wrong'}),request),{accepted:false});
 assert.deepEqual(await mockup.evaluate(request=>window.desktop.appendToEditor({...request,editorTabId:999999}),request),{accepted:false});
 await editor.evaluate(()=>{window.acceptAppends=null;window.lastAppend=null;});
 await mockup.evaluate(request=>{window.appendFinished=false;window.pendingAppend=window.desktop.appendToEditor(request).then(result=>{window.appendFinished=true;return result;});},request);
 await editor.waitForFunction(()=>!!window.lastAppend);const requestId=await editor.evaluate(()=>window.lastAppend.requestId);
 await review.evaluate(id=>window.desktop.appendCaptureResult(id,true),requestId);assert.equal(await mockup.evaluate(()=>window.appendFinished),false);
 await editor.evaluate(id=>window.desktop.appendCaptureResult(id,true),requestId);assert.deepEqual(await mockup.evaluate(()=>window.pendingAppend),{accepted:true});
 await editor.evaluate(()=>window.lastAppend=null);
 await mockup.evaluate(request=>{window.pendingAppend=window.desktop.appendToEditor(request);},request);await editor.waitForFunction(()=>!!window.lastAppend);
 await editor.goto(pathToFileURL(path.join(fixture,'pages/editor.html')).href+'?capture=capture-fixture-other');await editor.waitForFunction(()=>window.fixtureReady);
 assert.deepEqual(await mockup.evaluate(()=>window.pendingAppend),{accepted:false});
 pass('Append targets exact editor/capture and accepts acknowledgements only from that owner; navigation cancels pending requests');

 const png=await app.evaluate(({nativeImage})=>[...nativeImage.createFromBitmap(Buffer.from([20,60,100,255,20,60,100,255,20,60,100,255,20,60,100,255]),{width:2,height:2}).toPNG()]);
 const jsonPath=await review.evaluate(()=>window.desktop.downloadDesign(new TextEncoder().encode(JSON.stringify({manual:true,fixture:'saved'})).buffer,'Annotator Desk/report.json'));
 const again=await review.evaluate(()=>window.desktop.downloadDesign(new TextEncoder().encode('{"manual":true}').buffer,'report.json'));
 const pngPath=await mockup.evaluate(bytes=>window.desktop.downloadDesign(new Uint8Array(bytes).buffer,'pair.png'),png);
 assert(jsonPath.startsWith(downloads+path.sep)&&pngPath.startsWith(downloads+path.sep));assert.notEqual(jsonPath,again);assert.equal(JSON.parse(await readFile(jsonPath,'utf8')).fixture,'saved');assert.equal((await readFile(pngPath)).subarray(1,4).toString(),'PNG');
 for(const name of ['../unsafe.json','other/path.png','C:\\unsafe.png','bad.exe','NUL.json','bad.json:stream','bad?.json']){
  const reason=await review.evaluate(async name=>{try{await window.desktop.downloadDesign(new TextEncoder().encode('{}').buffer,name);return null;}catch(error){return error.message;}},name);assert.match(reason||'',/filename|PNG or JSON/);
 }
 await rejected(review,'downloadDesign',[[...new TextEncoder().encode('not JSON')],'bad.json'],/valid JSON/);
 await rejected(mockup,'downloadDesign',[[1,2,3],'bad.png'],/image could not/);
 pass('PNG/JSON downloads stay in isolated output, preserve type and choose unique names; paths/devices/invalid formats reject');

 await editor.evaluate(()=>window.desktop.copyText('Fixture clipboard text'));assert.equal(await app.evaluate(({app})=>app.annotatorTestClipboard.readText()),'Fixture clipboard text');
 await editor.evaluate(bytes=>window.desktop.copyImage(new Uint8Array(bytes).buffer),png);
 assert.deepEqual(await app.evaluate(({app})=>app.annotatorTestClipboard.readImage().getSize()),{width:2,height:2});
 const pasted=await editor.evaluate(()=>window.desktop.pasteImage());assert.match(pasted.dataUrl,/^data:image\/png;base64,/);assert.deepEqual(pasted.viewport,{width:2,height:2});
 assert.equal(await editor.evaluate(()=>typeof window.desktop.annotatorTestClipboard),'undefined');await app.evaluate(({app})=>app.annotatorTestClipboard.clear());
 await rejected(editor,'pasteImage',[],/no image/);
 pass('Copy/paste IPC uses testing-only memory clipboard with real PNG normalization; renderer has no test accessor');
 const policy=await app.evaluate(({app,BrowserWindow},id)=>{
  const win=BrowserWindow.fromId(id),probe=()=>{let prevented=false;win.webContents.emit('will-prevent-unload',{preventDefault:()=>{prevented=true;}});return prevented;};
  app.annotatorTestDiscardChanges=false;const keep=probe();app.annotatorTestDiscardChanges=true;const discard=probe();app.annotatorTestDiscardChanges=false;return{keep,discard};
 },reviewRef.tabId);assert.deepEqual(policy,{keep:false,discard:true});assert.equal(await review.evaluate(()=>typeof window.desktop.annotatorTestDiscardChanges),'undefined');
 pass('Testing close guard defaults to Keep editing and only main-process explicit consent permits discard, with no native summary');
 assert.deepEqual(errors,[]);await writeFile(path.join(output,'results.json'),JSON.stringify({checks,homeId,editorRef,design:a,reviewRef,downloads:[jsonPath,pngPath]},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}catch(error){
 if(app){
  const diagnostics=await app.evaluate(({BrowserWindow},fixture)=>{
   const path=process.mainModule.require('node:path'),fs=process.mainModule.require('node:fs'),{pathToFileURL}=process.mainModule.require('node:url');
   const pages=path.join(fixture,'pages');
   return{pages,realPages:fs.realpathSync(pages),expectedCaptureUrl:pathToFileURL(path.join(pages,'capture.html')).href,windows:BrowserWindow.getAllWindows().map(win=>({id:win.id,url:win.webContents.getURL(),mainFrameUrl:win.webContents.mainFrame.url}))};
  },fixture).catch(diagnosticError=>({error:diagnosticError.message}));
  console.error('Native fixture failure diagnostics: '+JSON.stringify({fixture,profile,diagnostics}));
 }
 console.error(error);throw error;
}
finally{if(app){await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(win=>win.destroy())).catch(()=>{});await app.close().catch(()=>{});}if(!sandbox.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(sandbox).startsWith('annotator-native-endpoints-'))throw new Error('Unexpected fixture path');await rm(sandbox,{recursive:true,force:true});}
