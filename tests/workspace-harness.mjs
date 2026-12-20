import {mkdtemp, mkdir, cp, rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {seedWorkspace} from './workspace-fixture.mjs';

export async function workspace({desktop=false, viewport={width:1440,height:900}, source, label='workspace'}={}) {
  const root=path.resolve(import.meta.dirname,'..');
  const dir=await mkdtemp(path.join(tmpdir(),'annotator-workspace-'));
  const profile=path.join(dir,'profile');
  const output=path.join(root,desktop?'desktop-app/output':'output/playwright',label);
  await mkdir(output,{recursive:true});
  let browser, origin;
  async function close() {
    try { await browser?.close(); }
    finally {
      if (path.dirname(dir)!==path.resolve(tmpdir()) || !path.basename(dir).startsWith('annotator-workspace-')) throw Error('Invalid test directory');
      await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150});
    }
  }
  try {
    if (desktop) {
      browser=await (await import('../desktop-app/tests/editor-harness.mjs')).launchEditorTest(profile,{viewport});
      origin=browser.origin;
    } else {
      const extension=path.join(dir,'unpacked');
      for (const file of ['manifest.json','pages','src','icons']) await cp(path.join(source||root,file),path.join(extension,file),{recursive:true});
      browser=await (await import('playwright')).chromium.launchPersistentContext(profile,{
        channel:'chromium',headless:true,acceptDownloads:true,downloadsPath:path.join(dir,'downloads'),viewport,
        args:['--disable-extensions-except='+extension,'--load-extension='+extension,
          '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']
      });
      const worker=browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
      origin='chrome-extension://'+new URL(worker.url()).host;
    }
    const page=await browser.newPage(),errors=[];
    page.setDefaultTimeout(15000);
    page.on('pageerror', e=>errors.push(e.message));
    const queue=async()=>{await page.goto(origin+'/pages/queue.html');await page.locator('.list-tab.active').waitFor();};
    await queue();
    const seed=async opts=>page.evaluate(seedWorkspace,opts);
    const editor=async id=>{
      await page.goto(origin+'/pages/editor.html?capture='+encodeURIComponent(id));
      await page.locator('#annotationCanvas[data-view-scale]').waitFor();
      await page.evaluate(()=>document.fonts.ready);
    };
    const snap=async name=>page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
    const downloads=path.join(desktop?profile:dir,'downloads');
    return {origin,browser,page,errors,queue,seed,editor,output,snap,close,downloads};
  } catch (e) {await close();throw e;}
}
