import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve('.'), output = path.resolve('output/playwright/reorder-screenshots');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'annotator-reorder-'));
const browser = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true,
  viewport: { width: 1440, height: 960 }, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
browser.setDefaultTimeout(15000);
let page;
const errors = [], checks = [];
function pass(text) { checks.push(text); console.log('PASS ' + text); }
try {
  let worker = browser.serviceWorkers()[0]; if (!worker) worker = await browser.waitForEvent('serviceworker');
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  page = await browser.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  const listId = await page.evaluate(async () => {
    const db = await import('../src/db.js'), list = await db.createSession('Reorder screenshots');
    const shots = [];
    for (const [index, letter] of [...'ABCDEFGHIJ'].entries()) {
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 400;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = ['#dcecff', '#c5f0d0', '#ffe0b0'][index % 3]; ctx.fillRect(0, 0, 640, 400);
      ctx.fillStyle = '#123'; ctx.font = '32px sans-serif'; ctx.fillText(`Page ${letter}`, 200, 350);
      shots.push({ id: `shot-${letter}`, originalBlob: await new Promise(resolve => canvas.toBlob(resolve)),
        pageTitle: `Page ${letter}`, url: `https://example.com/${letter}`, capturedAt: new Date().toISOString(), devicePixelRatio: 1 });
    }
    await db.saveCapture({ ...shots[0], id: 'reorder-capture', sessionId: list.id, initialScreenshots: shots });
    return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=reorder-capture`); await page.locator('#canvasLoading').waitFor({ state: 'hidden' });
  const tabs = page.locator('#screenshotTabs'), canvas = page.locator('#annotationCanvas');
  const tab = letter => tabs.locator(`[data-screenshot-id="shot-${letter}"] [role="tab"]`);
  const button = name => page.getByRole('button', { name, exact: true });
  const order = () => tabs.locator('.screenshot-tab-wrap').evaluateAll(nodes => nodes.map(node => node.dataset.screenshotId.replace('shot-', '')).join(''));
  const active = () => tabs.locator('[aria-selected="true"]').evaluate(el => el.parentElement.dataset.screenshotId);
  async function choose(letter) { await tab(letter).click(); await page.waitForFunction(title => !document.querySelector('#editorApp').inert && document.querySelector('#pageTitle').textContent === title, `Page ${letter}`); }
  async function draw(x, y, width, height) {
    const bounds = await canvas.boundingBox(); const point = (x, y) => [bounds.x + x / 640 * bounds.width, bounds.y + y / 400 * bounds.height];
    await page.mouse.move(...point(x, y)); await page.mouse.down(); await page.mouse.move(...point(x + width, y + height), { steps: 3 }); await page.mouse.up();
  }
  async function history(name, expected) { await button(name).click(); await page.waitForFunction(expected => [...document.querySelectorAll('.screenshot-tab-wrap')].map(el => el.dataset.screenshotId.replace('shot-', '')).join('') === expected && !document.querySelector('#editorApp').inert, expected); }
  await button('Move').click(); await draw(40, 50, 140, 100);
  await choose('B'); await draw(320, 170, 180, 90);
  await page.locator('#viewMode').selectOption('actual'); await button('Zoom in').click();
  const originalScale = await canvas.getAttribute('data-view-scale');
  await tabs.evaluate(el => el.scrollLeft = 0);
  // Drag from the thumbnail image itself; it must move the tab rather than drag an image URL.
  const source = await tab('B').locator('img').boundingBox(), target = await tab('A').boundingBox();
  await page.mouse.move(source.x + 15, source.y + 15); await page.mouse.down();
  await page.mouse.move(target.x + 8, target.y + target.height / 2, { steps: 12 }); await page.mouse.up();
  assert.equal(await order(), 'BACDEFGHIJ'); assert.equal(await active(), 'shot-B');
  assert.equal(await canvas.getAttribute('data-view-scale'), originalScale);
  assert.equal(await page.locator('#pageTitle').textContent(), 'Page B');
  assert.equal(await tab('B').getAttribute('aria-label'), 'Screenshot 1');
  assert((await page.locator('#regionList').textContent()).includes('Screenshot 2'));
  await history('Undo', 'ABCDEFGHIJ'); await history('Redo', 'BACDEFGHIJ');
  pass('Native thumbnail drag, insertion order, numbering, active image and view preservation, Undo/Redo');

  await tabs.evaluate(el => el.scrollLeft = 0);
  const start = await tab('B').boundingBox(), strip = await tabs.boundingBox();
  await page.mouse.move(start.x + 30, start.y + 20); await page.mouse.down();
  await page.mouse.move(strip.x + strip.width - 8, strip.y + 20, { steps: 15 });
  await page.waitForFunction(() => { const el = document.querySelector('#screenshotTabs'); return el.scrollLeft >= el.scrollWidth - el.clientWidth - 2; }, null, { polling: 100 });
  const last = await tab('J').boundingBox();
  await page.mouse.move(last.x + last.width - 5, last.y + 20, { steps: 5 }); await page.mouse.up();
  assert.equal(await order(), 'ACDEFGHIJB'); assert.equal(await active(), 'shot-B');
  await history('Undo', 'BACDEFGHIJ'); await history('Redo', 'ACDEFGHIJB');
  pass('Edge auto-scroll reaches hidden thumbnails and allows moving to the end');
  await tab('B').press('Alt+ArrowLeft'); assert.equal(await order(), 'ACDEFGHIBJ');
  await history('Undo', 'ACDEFGHIJB');
  const before = await order();
  await tab('B').dragTo(tab('B')); assert.equal(await order(), before);
  await choose('C'); await button('Remove').click(); await draw(20, 30, 150, 60);
  await tab('D').hover(); await tabs.locator('[data-screenshot-id="shot-D"] .screenshot-trash').click();
  assert.equal(await order(), 'ACEFGHIJB'); await history('Undo', 'ACDEFGHIJB');
  pass('Keyboard reorder, self-drop no-op and hover-trash removal/Undo remain compatible');
  await page.screenshot({ path: path.join(output, 'reordered-screenshots.png') });
  await button('Add to List').click(); await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('#nextActionOverlay').waitFor();
  const result = await page.evaluate(async id => {
    const db = await import('../src/db.js'), [note] = await db.listNotes(id), list = await db.getSession(id);
    const exporter = await import('../src/export.js'), archive = await exporter.buildListArchive(list, [note]);
    const bytes = new Uint8Array(await archive.blob.arrayBuffer()), view = new DataView(bytes.buffer);
    let manifest, offset = 0;
    while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
      const length = view.getUint32(offset + 18, true), nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true);
      const start = offset + 30, dataStart = start + nameLength + extraLength;
      if (new TextDecoder().decode(bytes.slice(start, start + nameLength)) === 'manifest.json') manifest = JSON.parse(new TextDecoder().decode(bytes.slice(dataStart, dataStart + length)));
      offset = dataStart + length;
    }
    return { ids: note.screenshots.map(shot => shot.id), shapes: note.annotations, comments: note.comments, manifest,
      summary: exporter.reviewSummary(list, [note], 'reordered.zip'), colors: await Promise.all(note.screenshots.map(async shot => {
        const bitmap = await createImageBitmap(shot.annotatedBlob), canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close(); return [...ctx.getImageData(5, 5, 1, 1).data].slice(0, 3);
      })) };
  }, listId);
  assert.equal(result.ids.map(id => id.replace('shot-', '')).join(''), 'ACDEFGHIJB');
  assert.equal(result.shapes.length, 3); assert.equal(result.comments[0].move.source.screenshotId, 'shot-A'); assert.equal(result.comments[0].move.destination.screenshotId, 'shot-B');
  assert.equal(result.shapes[2].screenshotId, 'shot-C'); assert.equal(result.comments[1].type, 'remove');
  assert.deepEqual(result.colors[0], [220, 236, 255]); assert.deepEqual(result.colors[9], [197, 240, 208]);
  assert.deepEqual(result.manifest.items[0].screenshots.map(shot => shot.id), result.ids);
  assert.deepEqual(result.manifest.items[0].references.map(ref => ref.screenshotLabel), ['Screenshot 1', 'Screenshot 10', 'Screenshot 2']);
  assert(result.summary.includes('(Screenshot 10)')); assert(result.summary.includes('(Screenshot 2)'));
  assert.deepEqual(errors, []); pass('Saved/ZIP screenshot order, source pixels, cross-image Move identities and copied reference labels');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, result }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, output }));
} catch (error) { console.error(error); if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error; }
finally { await browser.close(); if (!profile.startsWith(path.resolve(tmpdir()) + path.sep) || !path.basename(profile).startsWith('annotator-reorder-')) throw new Error('Unexpected test profile'); await rm(profile, { recursive: true, force: true }); }
