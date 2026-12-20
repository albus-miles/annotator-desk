import { chromium } from 'playwright';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const mobile = process.argv.includes('--mobile');
const root = path.resolve('.'), output = path.resolve('output/playwright', mobile ? 'sectionalizer-mobile' : 'sectionalizer');
await mkdir(output, { recursive: true });
const temporaryRoot = path.resolve(tmpdir());
const sandbox = await mkdtemp(path.join(temporaryRoot, 'annotator-sectional-test-'));
const extension = path.join(sandbox, 'extension');
// Only this isolated test copy receives site permissions, so actual Chrome APIs
// can capture the fixture without clicking the user's physical toolbar.
await mkdir(extension);
for (const folder of ['src', 'pages', 'icons']) await cp(path.join(root, folder), path.join(extension, folder), { recursive: true });
const background = (await readFile(path.join(extension,'src/background.js'),'utf8'))
  .replace('chrome.contextMenus.onClicked.addListener((info, tab) => {', 'chrome.contextMenus.onClicked.addListener(globalThis.testMenuClick = (info, tab) => {')
  .replace('withCaptureWindow(tab, () => startSectionalCapture(tab)).catch(error => openCaptureError(error.message));', 'globalThis.testSectionalPromise = withCaptureWindow(tab, () => startSectionalCapture(tab)).catch(error => openCaptureError(error.message));');
await writeFile(path.join(extension,'src/background.js'),background + '\nglobalThis.testStartSectionalCapture = startSectionalCapture;\n');
const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
manifest.host_permissions = ['<all_urls>'];
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
const server = http.createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.end(`<!doctype html><title>Sectionalizer fixture</title><style>
    *{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;height:2250px}
    .part{height:750px;padding:70px 30px;font:32px sans-serif}.one{background:rgb(240,100,80)}.two{background:rgb(80,200,120)}.three{background:rgb(70,120,240)}
    #sticky{position:fixed;top:0;left:0;right:0;height:40px;background:rgb(10,20,30);color:white;font:18px sans-serif}
    </style><div id="sticky">Fixed header — first section only</div><div class="part one">Section A</div><div class="part two">Section B<div id="flowSticky" style="position:sticky;top:0;height:100px;background:rgb(220,180,40)">Sticky content retained</div></div><div class="part three">Section C</div>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const errors = [], checks = [];
try {
  browser = await chromium.launchPersistentContext(path.join(sandbox, 'profile'), { channel: 'chromium', headless: true, viewport: mobile ? {width:360,height:710} : { width: 900, height: 700 }, acceptDownloads: true, downloadsPath: path.join(output, 'downloads'), args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  browser.setDefaultTimeout(15000);
  browser.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  let worker = browser.serviceWorkers()[0]; if (!worker) worker = await browser.waitForEvent('serviceworker');
  const extensionOrigin = `chrome-extension://${new URL(worker.url()).host}`;
  assert.equal(new URL(worker.url()).host, 'kkhlaaimgjakjbdgjebjodpfcdocdgld');
  // Let the extension's first-install Welcome tab settle before choosing a source.
  await worker.evaluate(async () => {
    for(let i=0;i<40;i++){
      if((await chrome.tabs.query({})).some(tab=>tab.url?.includes('/pages/welcome.html')))return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  });
  const source = await browser.newPage(); await source.goto(origin); await source.bringToFront();
  await source.evaluate(() => scrollTo({ top: 300, behavior: 'instant' }));
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]);
  const id = await worker.evaluate(async tab => { globalThis.testMenuClick({menuItemId:'sectionalizer'},tab);return globalThis.testSectionalPromise; }, tab);
  const popup = browser.pages().find(page => page.url().includes('sectionalizer.html'));
  assert(popup, 'Separate Sectionalizer window must open.');
  await popup.locator('#complete').waitFor({ state: 'visible' });
  await popup.waitForFunction(() => !document.querySelector('#complete').disabled);
  assert.equal(await source.evaluate(() => scrollY), 300);
  assert.equal(await source.locator('#sticky').evaluate(el => el.style.visibility), '');
  assert.equal(await source.locator('#flowSticky').evaluate(el => el.style.position), 'sticky');
  assert.equal(await source.locator('html').evaluate(el => getComputedStyle(el).scrollBehavior), 'smooth');
  const capture = await popup.evaluate(async id => {
    const db = await import('../src/db.js'); const c = await db.getCapture(id);
    return { width:c.sectionalWidth,height:c.sectionalHeight,tiles:c.sectionalTiles.map(t=>({y:t.y,height:t.height})),sessionId:c.sessionId };
  }, id);
  assert.equal(capture.height, 2250); assert(capture.tiles.length >= 3);
  checks.push('Real scrolling Chrome capture; original scroll and styles restored; stable ID');
  // Exercise cancellation before later editor viewport changes resize this
  // headless browser's shared native window.
  await source.bringToFront();
  const cancellationPopup = browser.waitForEvent('page');
  await worker.evaluate(tab => { globalThis.testCancellationPromise = globalThis.testStartSectionalCapture(tab); }, tab);
  const cancelPopup = await cancellationPopup; await cancelPopup.waitForURL('**/sectionalizer.html?**');
  await cancelPopup.locator('#status').filter({hasText:'Capturing page…'}).waitFor();
  const canceled = cancelPopup.waitForEvent('close');
  await cancelPopup.locator('#cancel').click(); await canceled;
  await worker.evaluate(async () => globalThis.testCancellationPromise);
  assert.equal(await source.evaluate(()=>scrollY),300);
  assert.equal(await source.locator('#sticky').evaluate(el=>el.style.visibility),'');
  checks.push('Cancellation stops capture and restores source scroll/styles');
  await popup.bringToFront();
  async function cutAt(y) {
    await popup.evaluate(y => {
      const viewport = document.querySelector('#viewport'), remaining = document.querySelector('#remaining');
      viewport.scrollTop = Math.max(0, y - viewport.clientHeight / 2);
    }, y);
    const bounds = await popup.locator('#remaining').boundingBox();
    await popup.mouse.click(bounds.x + bounds.width / 2, bounds.y + y);
    await popup.waitForFunction(() => !document.querySelector('#undo').disabled);
  }
  // The page is displayed at natural scale here, but honor scaled windows.
  let displayedWidth = (await popup.locator('#remaining').boundingBox()).width;
  const scale = displayedWidth / capture.width;
  await cutAt(750 * scale);
  await popup.waitForFunction(() => document.querySelector('#count').textContent === '1');
  assert(Math.abs((await popup.locator('#remaining').boundingBox()).height - 1500 * scale) < 2);
  await popup.locator('#undo').click();
  await popup.waitForFunction(() => document.querySelector('#count').textContent === '0');
  await cutAt(750 * scale); await popup.waitForFunction(() => document.querySelector('#count').textContent === '1');
  await cutAt(750 * scale); await popup.waitForFunction(() => document.querySelector('#count').textContent === '2');
  await popup.screenshot({ path: path.join(output, 'two-cuts.png') });
  // Draft survives reloading the cutting window.
  popup.once('dialog',dialog=>dialog.accept());
  await popup.reload(); await popup.waitForFunction(() => document.querySelector('#count').textContent === '2');
  const closed = popup.waitForEvent('close');
  const editorOpened = browser.waitForEvent('page');
  await popup.locator('#complete').click(); await closed;
  const editor = await editorOpened;
  await editor.waitForURL('**/editor.html?capture=' + id);
  if (mobile) await editor.setViewportSize({width:1440,height:960});
  await editor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  assert.equal(await editor.getByRole('tab').count(), 3);
  const pixels = await editor.evaluate(async id => {
    const c = await (await import('../src/db.js')).getCapture(id);
    return Promise.all(c.initialScreenshots.map(async shot => {
      const bitmap = await createImageBitmap(shot.originalBlob);
      const canvas = document.createElement('canvas'); canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
      // Sample the clear top row; text glyph anti-aliasing differs across platforms.
      return { height:shot.height, top:shot.sectionTop, bottom:shot.sectionBottom, center:[...ctx.getImageData(10,400,1,1).data].slice(0,3), nearTop:[...ctx.getImageData(10,1,1,1).data].slice(0,3), sticky:[...ctx.getImageData(50,180,1,1).data].slice(0,3) };
    }));
  }, id);
  assert.deepEqual(pixels.map(p=>p.height), [750,750,750]);
  assert.deepEqual(pixels.map(p=>p.center), [[240,100,80],[80,200,120],[70,120,240]]);
  assert.deepEqual(pixels[0].nearTop,[10,20,30]);
  assert.deepEqual(pixels[1].nearTop,[80,200,120]);
  assert.deepEqual(pixels[1].sticky,[220,180,40], 'Sticky page content must remain captured in its normal position.');
  checks.push('Exact consecutive section pixels; repeated fixed header suppressed; Undo and draft reload');
  await editor.getByRole('tab',{name:'Screenshot 2',exact:true}).click();
  await editor.locator('[data-tool="remove"]').click();
  const bounds = await editor.locator('#annotationCanvas').boundingBox();
  await editor.mouse.move(bounds.x+50,bounds.y+100);await editor.mouse.down();await editor.mouse.move(bounds.x+220,bounds.y+200);await editor.mouse.up();
  const editorClosed = editor.waitForEvent('close');
  await editor.locator('#completeButton').click();await editorClosed;
  const lists = await browser.newPage();await lists.goto(extensionOrigin+'/pages/queue.html');
  assert.equal(await lists.locator('.note-card').count(),0);
  const downloads = await worker.evaluate(async()=>chrome.downloads.search({limit:1,orderBy:['-startTime']}));
  const zip = await readFile(downloads[0].filename);
  for(const name of ['001-annotation.png','001-screenshot-2-annotation.png','001-screenshot-3-annotation.png','item-01-remove.png']) assert(zip.includes(Buffer.from(name)), name);
  checks.push('Sections open as normal Annotator screenshots; no-text Remove and complete ZIP');
  // Failure restores the source even after capture has started modifying it.
  await source.bringToFront();
  await worker.evaluate(async tab => {
    const original=chrome.tabs.captureVisibleTab;chrome.tabs.captureVisibleTab=async()=>{throw new Error('Fixture capture failure');};
    try{await globalThis.testStartSectionalCapture(tab);}finally{chrome.tabs.captureVisibleTab=original;}
  }, tab);
  const errorPopup=browser.pages().find(p=>p.url().includes('sectionalizer.html'));
  await errorPopup.locator('#status').filter({hasText:'Fixture capture failure'}).waitFor();
  assert.equal(await source.evaluate(()=>scrollY),300);
  assert.equal(await source.locator('#sticky').evaluate(el=>el.style.visibility),'');
  await errorPopup.locator('#cancel').click();
  checks.push('Capture failure reports in popup and restores the source');
  assert.deepEqual(errors,[]);
  await writeFile(path.join(output,'results.json'),JSON.stringify({checks,pixels,capture,mobile,output},null,2));
  console.log(JSON.stringify({passed:checks.length,checks,mobile,output}));
}catch(error){
  console.error(error);
  if(browser)for(const page of browser.pages()){console.error(page.url(),await page.locator('#status,#toast,#errorMessage').allTextContents());await page.screenshot({path:path.join(output,'failure-'+browser.pages().indexOf(page)+'.png')}).catch(()=>{});}
  throw error;
}finally{
  if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));
  if(!sandbox.startsWith(temporaryRoot+path.sep)||!path.basename(sandbox).startsWith('annotator-sectional-test-'))throw new Error('Unexpected test workspace.');
  await rm(sandbox,{recursive:true,force:true});
}
