import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve(import.meta.dirname,'..'), native=process.argv.includes('--desktop');
const output=path.join(root,native?'desktop-app/output/library':'output/playwright/library');
await mkdir(output,{recursive:true});
const temporaryRoot=path.resolve(tmpdir()),profile=await mkdtemp(path.join(temporaryRoot,'annotator-library-'));
const browser=native ? await (await import('../desktop-app/tests/editor-harness.mjs')).launchEditorTest(profile,{viewport:{width:1440,height:960}}) : await (await import('playwright')).chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,acceptDownloads:true,downloadsPath:path.join(profile,"downloads"),viewport:{width:1440,height:960},
  args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`,'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
let page;const errors=[];
try {
  let origin=browser.origin;
  if(!native){let worker=browser.serviceWorkers()[0];if(!worker)worker=await browser.waitForEvent('serviceworker');origin=`chrome-extension://${new URL(worker.url()).host}`;}
  page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  page.setDefaultTimeout(10000);
  await page.locator('#emptyList').waitFor();
  const check = await page.evaluate(async () => {
    const db = await import('../src/db.js');
    const { reviewSummary } = await import('../src/export.js');
    const session = await db.createSession('Storefront');
    const sessionId = session.id;
    const capturedAt = new Date().toISOString();
    async function image(id, width, height, color) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#181e31';
      ctx.font = 'bold 40px sans-serif';
      ctx.fillText(id, 60, 100);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      return { id, name: id, width, height, pageTitle: id, url: 'https://example.org/', capturedAt,
        originalBlob: blob, annotatedBlob: blob, baseBlob: blob };
    }
    const a = await image('Checkout', 900, 600, '#e7eafb');
    const b = await image('Confirmation', 530, 1000, '#d8fdec');
    await db.saveCapture({ ...a, id: 'finder', sessionId, initialScreenshots: [a,b] });
    const whole = { ...a, sessionId, comment: 'Simplify the header.' };
    delete whole.id;
    const detail = { ...whole, screenshots: [a,b], comment: '1. Align the total.',
      comments: [{ number: 1, text: 'Align the total.', type: 'region', groupId: 'r', options: {} }],
      annotations: [{ groupId: 'r', screenshotId: a.id, x: 50, y: 60, width: 250, height: 90, type: 'region' }] };
    const pair = await Promise.all([db.saveNote(whole), db.saveNote(detail)]);
    const summary = reviewSummary(session, pair, 'review.zip');
    const surprise = await db.saveNote({ ...whole, comment: 'New work' });
    const added = await db.clearSessionNotes(sessionId, pair);
    await db.deleteNote(surprise.id);
    const edited = await db.saveNote({ ...pair[0], comment: 'Simplify the page header.' });
    const stale = await db.saveNote(pair[0]).then(() => false, () => true);
    const changed = await db.clearSessionNotes(sessionId, pair);
    const invalid = await db.reorderNotes(sessionId, [edited.id, edited.id]).then(() => false, () => true);
    const orphan = await db.saveNote({ ...whole, sessionId: 'missing' }).then(() => false, () => true);
    const snapshot = await db.readLibrary(sessionId);
    return { added, changed, stale, invalid, orphan, count: await db.countNotes(),
      sequences: snapshot.notes.map(note => note.sequence), summary };
  });
  assert.match(check.summary, /^Item 1 - Simplify the header\.[\s\S]+Item 2 - Align the total\./);
  assert.match(check.summary, /item-02-reference/);
  delete check.summary;
  assert.deepEqual(check, { added:false, changed:false, stale:true, invalid:true, orphan:true, count:2, sequences:[1,2] });
  await page.reload();
  await page.locator('.note-card').nth(1).waitFor();
  await page.locator('.note-thumbnail').evaluateAll(images => Promise.all(images.map(img => img.decode())));
  await page.screenshot({path:path.join(output,'lists.png')});
  if (!native) {
    for (const width of [375, 740, 1440]) {
      await page.setViewportSize({ width, height: 920 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
    }
  }
  await page.fill('#searchNotes','confirmation');
  assert.equal(await page.locator('.note-card:visible').count(),1);
  assert(await page.isDisabled('#completeListButton'));
  await page.click('.note-card:visible .thumbnail-button');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#dialogImage').naturalHeight === 1000);
  await page.click('#actualSize');
  assert.equal(await page.locator('#dialogImage').evaluate(image => image.height),1000);
  await page.keyboard.press('Escape');
  await page.click('#resetSearch');
  await page.locator('.edit-button').nth(1).click();
  assert.equal(await page.inputValue('.edit-comment'),'');
  await page.fill('.edit-comment','Use the April layout.');
  await page.click('.save-edit');
  await page.getByText('Use the April layout.',{exact:false}).first().waitFor();
  assert.equal(await page.locator('.note-comment').nth(1).textContent(),'Use the April layout.\n\n1. Align the total.');
  await page.click('#exportButton');
  await page.getByText('ZIP saved. All items kept.',{exact:true}).waitFor({timeout:30000});
  assert.equal(await page.locator('.note-card').count(),2);
  const race = await page.evaluate(async () => {
    const db = await import('../src/db.js');
    const { exportList } = await import('../src/export.js');
    const list = await db.getActiveSession();
    const snapshot = await db.listNotes(list.id);
    const other = await db.createSession('Separate work');
    const item = { ...snapshot[0], sessionId:other.id };
    for (const key of ['id','revision','updatedAt']) delete item[key];
    await db.saveNote(item);
    const clipboard = await exportList(list, snapshot, async () => { throw new Error('Busy'); })
      .then(() => false, error => error.message.includes('Clipboard'));
    const changed = await exportList(list, snapshot, async () => {
      await db.saveNote({ ...snapshot[0], comment:'Edited during download' });
    }).then(() => false, error => error.message.includes('List changed'));
    return [clipboard, changed, await db.countNotes(list.id), await db.countNotes(other.id)];
  });
  assert.deepEqual(race,[true,true,2,1]);
  await page.goto(origin + '/pages/editor.html?capture=finder');
  const canvas = page.locator('#annotationCanvas');
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + 30,box.y + 36);
  await page.mouse.down();
  await page.mouse.move(box.x + 280,box.y + 126,{steps:5});
  await page.mouse.up();
  await page.locator('#regionList textarea').waitFor();
  await page.keyboard.press('Control+f');
  await page.check('#onlyIncomplete');
  assert.equal(await page.locator('#boxResults button').count(),1);
  await page.click('#boxResults button');
  await page.fill('#regionList textarea','Fix heading contrast');
  await page.getByRole('tab').nth(1).click();
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width === 530);
  await page.click('#findBox');
  await page.fill('#boxQuery','contrast');
  await page.screenshot({path:path.join(output,'finder.png')});
  await page.press('#boxQuery','Enter');
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width === 900 &&
    document.activeElement === document.querySelector('#regionList textarea'));
  // Reproduce a release with no intermediate move delivered to the editor.
  await page.selectOption('#viewMode','actual');
  await page.click('[data-tool="select"]');
  const original = await canvas.boundingBox();
  const region = page.locator('.annotation-region > rect').first();
  const before = Number(await region.getAttribute('x'));
  await page.mouse.move(original.x + 100, original.y + 80);
  await page.mouse.down();
  await page.evaluate(() => {
    const skip = event => event.stopImmediatePropagation();
    window.addEventListener('pointermove',skip,true);
    window.addEventListener('pointerup',() => window.removeEventListener('pointermove',skip,true),
      { capture:true, once:true });
  });
  await page.mouse.move(original.x + 180, original.y + 80);
  await page.mouse.up();
  assert(Math.abs(Number(await region.getAttribute('x')) - before - 80) < 1, 'Move lost release position');
  await page.click('#undoButton');
  await page.waitForFunction(x => {
    const box = document.querySelector('.annotation-region > rect');
    return box && Math.abs(Number(box.getAttribute('x')) - x) < 1;
  }, before);
  assert.deepEqual(errors,[]);
  console.log('PASS atomic lists, mixed instructions, search, preview, edits, ZIP, box navigation and release coordinates');
} catch (error) {
  console.error(errors);
  if (page) await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  await browser.close();
  if (!profile.startsWith(temporaryRoot+path.sep) || !path.basename(profile).startsWith('annotator-library-')) throw new Error('Invalid profile');
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:150});
}
