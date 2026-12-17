import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root = path.resolve('.'), output = path.resolve('output/playwright/grid-rails-locks');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'annotator-rails-'));
const browser = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true,
  viewport: { width: 1440, height: 1400 }, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
browser.setDefaultTimeout(15000); let page;
const errors = [], checks = [];
function pass(text) { checks.push(text); console.log('PASS ' + text); }
try {
  let worker = browser.serviceWorkers()[0]; if (!worker) worker = await browser.waitForEvent('serviceworker');
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  page = await browser.newPage(); page.on('pageerror', error => errors.push(error.message)); await page.goto(`${origin}/pages/queue.html`);
  const listId = await page.evaluate(async () => {
    const db = await import('../src/db.js'), list = await db.createSession('Custom column proportions');
    const canvas = document.createElement('canvas'); canvas.width = 1000; canvas.height = 700;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#eef3ff'; ctx.fillRect(0, 0, 1000, 700);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    await db.saveCapture({ id: 'rails-capture', sessionId: list.id, originalBlob: blob, pageTitle: 'Weekly layout', url: 'https://example.com', capturedAt: new Date().toISOString() });
    return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=rails-capture`); await page.locator('#canvasLoading').waitFor({ state: 'hidden' });
  const canvas = page.locator('#annotationCanvas'), overlay = page.locator('.annotation-overlay'), cards = page.locator('#regionList .region-card');
  const button = name => page.getByRole('button', { name, exact: true });
  async function point(x, y) { const b = await canvas.boundingBox(); return [b.x + x / 1000 * b.width, b.y + y / 700 * b.height]; }
  async function drag(x1, y1, x2, y2) { await page.mouse.move(...await point(x1, y1)); await page.mouse.down(); await page.mouse.move(...await point(x2, y2), { steps: 5 }); await page.mouse.up(); }
  const line = (axis, index) => overlay.locator(`[data-group-id="region-1"] .grid-divider[data-axis="${axis}"][data-stop-index="${index}"]`);
  const firstBox = () => overlay.locator('[data-group-id="region-1"] > rect').first().evaluate(el => ({ x: +el.getAttribute('x'), y: +el.getAttribute('y'), width: +el.getAttribute('width'), height: +el.getAttribute('height') }));
  const near = (value, expected) => assert(Math.abs(value - expected) < 2, `${value} should be near ${expected}`);
  async function history(name, predicate) { await button(name).click(); await page.waitForFunction(predicate); }
  await drag(100, 100, 900, 500); await page.getByRole('button', { name: 'Split box 1 into 4 columns', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Rows for box 1', exact: true }).fill('2'); await page.getByRole('spinbutton', { name: 'Rows for box 1', exact: true }).press('Tab');
  await page.mouse.move(...await point(500, 200)); assert.equal(await canvas.evaluate(el => el.style.cursor), 'col-resize');
  await drag(500, 200, 580, 420); near(Number(await line('column', 1).getAttribute('x1')), 580);
  near(Number(await line('row', 0).getAttribute('y1')), 300); assert.equal(await cards.count(), 1);
  await drag(500, 300, 750, 360); near(Number(await line('row', 0).getAttribute('y1')), 360);
  near(Number(await line('column', 1).getAttribute('x1')), 580);
  await drag(580, 200, 950, 220); near(Number(await line('column', 1).getAttribute('x1')), 696);
  await history('Undo', () => Math.abs(+document.querySelector('[data-axis="column"][data-stop-index="1"]').getAttribute('x1') - 580) < 2);
  // Escape cancels a live divider gesture rather than committing it.
  await page.mouse.move(...await point(580, 200)); await page.mouse.down(); await page.mouse.move(...await point(620, 250), { steps: 3 }); await page.keyboard.press('Escape'); await page.mouse.up();
  near(Number(await line('column', 1).getAttribute('x1')), 580);
  await page.locator('#viewMode').selectOption('actual'); await button('Zoom in').click();
  await page.locator('#canvasStage').evaluate(el => el.scrollLeft = 100);
  await drag(580, 200, 600, 440); near(Number(await line('column', 1).getAttribute('x1')), 600);
  await history('Undo', () => Math.abs(+document.querySelector('[data-axis="column"][data-stop-index="1"]').getAttribute('x1') - 580) < 2);
  await page.locator('#viewMode').selectOption('fit');
  await button('Equal spacing').click(); near(Number(await line('column', 1).getAttribute('x1')), 500);
  await history('Undo', () => Math.abs(+document.querySelector('[data-axis="column"][data-stop-index="1"]').getAttribute('x1') - 580) < 2);
  pass('Column/row rail drag, independent axes, neighbor limits, zoom/scroll mapping, Equal spacing, Undo and Escape cancellation');

  await cards.first().locator('.box-controls summary').click();
  await page.getByRole('checkbox', { name: 'Lock proportions for box 1', exact: true }).check();
  await drag(900, 500, 950, 650);
  let rect = await firstBox(); near(rect.width / rect.height, 2); near(rect.width, 900); near(rect.height, 450);
  const height = page.getByRole('spinbutton', { name: 'Height for box 1', exact: true }); await height.fill('300'); await height.press('Tab');
  rect = await firstBox(); near(rect.width, 600); near(rect.height, 300);
  const scale = page.getByRole('spinbutton', { name: 'Scale percent for box 1', exact: true }); await scale.fill('50'); await button('Apply scale').click();
  rect = await firstBox(); near(rect.width, 300); near(rect.height, 150);
  near(Number(await line('column', 1).getAttribute('x1')), 280); near(Number(await line('row', 0).getAttribute('y1')), 197.5);
  await page.getByRole('checkbox', { name: 'Lock size for box 1', exact: true }).check();
  assert(await page.getByRole('spinbutton', { name: 'Width for box 1', exact: true }).isDisabled()); assert(await button('Apply scale').isDisabled());
  await drag(400, 250, 500, 350); rect = await firstBox(); near(rect.width, 300); near(rect.height, 150);
  await button('Select').click(); await drag(110, 160, 160, 200);
  rect = await firstBox(); near(rect.x, 150); near(rect.y, 140); near(rect.width, 300); near(rect.height, 150);
  pass('Aspect-locked boundary resize, precise dimensions, 50% scale, relative grid preservation, size lock and movement');

  await cards.first().getByRole('button', { name: 'Apply elsewhere', exact: true }).click();
  await drag(550, 100, 950, 400); assert.equal(await cards.count(), 1);
  const secondLines = overlay.locator('[data-group-id="region-2"] .grid-divider'); assert.equal(await secondLines.count(), 4);
  near(Number(await secondLines.nth(1).getAttribute('x1')), 790);
  await button('Select').click(); await button('Move').click(); await drag(50, 500, 250, 600); await drag(600, 500, 900, 650);
  await cards.last().locator('.box-controls summary').click();
  await page.getByRole('checkbox', { name: 'Lock proportions for box 3 destination', exact: true }).check();
  await page.getByRole('spinbutton', { name: 'Scale percent for box 3 destination', exact: true }).fill('50');
  await cards.last().getByRole('button', { name: 'Apply scale', exact: true }).click();
  await page.getByRole('combobox', { name: 'Box to resize for item 3', exact: true }).selectOption('2');
  await page.getByRole('checkbox', { name: 'Lock size for box 3 source', exact: true }).check();
  assert(await page.getByRole('spinbutton', { name: 'Width for box 3 source', exact: true }).isDisabled());
  assert(await cards.last().locator('.box-lock-row label').first().evaluate(el => {
    const input = el.querySelector('input').getBoundingClientRect(), range = document.createRange(); range.selectNode(el.lastChild);
    const text = range.getBoundingClientRect(); return Math.abs(input.y + input.height / 2 - text.y - text.height / 2) < 3;
  }), 'Lock checkbox and label should align on one row');
  pass('Move source and destination support independent scaling and locks');
  await page.screenshot({ path: path.join(output, 'custom-grid-and-box-locks.png') });
  await button('Add to List').click(); await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('#nextActionOverlay').waitFor();
  const result = await page.evaluate(async id => {
    const db = await import('../src/db.js'), [note] = await db.listNotes(id), list = await db.getSession(id), exporter = await import('../src/export.js');
    const archive = await exporter.buildListArchive(list, [note]), bytes = new Uint8Array(await archive.blob.arrayBuffer()), view = new DataView(bytes.buffer);
    let manifest, focused, offset = 0;
    while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
      const length = view.getUint32(offset + 18, true), nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true), start = offset + 30;
      const name = new TextDecoder().decode(bytes.slice(start, start + nameLength)), dataStart = start + nameLength + extraLength, content = bytes.slice(dataStart, dataStart + length);
      if (name === 'manifest.json') manifest = JSON.parse(new TextDecoder().decode(content));
      if (name === 'screenshots/item-01-reference.png') {
        const bitmap = await createImageBitmap(new Blob([content], { type: 'image/png' })), c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
        const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close(); focused = { pixel: [...ctx.getImageData(330, 170, 1, 1).data], size: [c.width, c.height] };
      }
      offset = dataStart + length;
    }
    return { shapes: note.annotations, comments: note.comments, manifest, focused, summary: exporter.reviewSummary(list, [note], 'rails.zip') };
  }, listId);
  assert.equal(result.shapes.length, 4); assert.deepEqual(result.shapes[0].boxConstraints, { aspectLocked: true, sizeLocked: true });
  assert.deepEqual(result.shapes[2].boxConstraints, { sizeLocked: true }); assert.deepEqual(result.shapes[3].boxConstraints, { aspectLocked: true });
  near(result.shapes[2].width, 200); near(result.shapes[3].width, 150); near(result.shapes[3].height, 75);
  assert(Math.abs(result.comments[0].options.grid.columnStops[1] - .6) < 1e-5); assert(Math.abs(result.comments[0].options.grid.rowStops[0] - .65) < 1e-5);
  assert(result.summary.includes('25%, 35%, 15%, 25%')); assert(result.summary.includes('65%, 35%')); assert(!result.summary.includes('equal-width columns'));
  assert.deepEqual(result.focused.size, [1000, 700]); assert(result.focused.pixel[0] > 220 && result.focused.pixel[1] < 110);
  assert(Math.abs(result.manifest.items[0].references[0].grids[0].columnStops[1] - .6) < 1e-5);
  assert.deepEqual(errors, []); pass('Linked normalized proportions, saved locks, original-resolution focused images, custom-width manifest and copied instructions');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, result }, null, 2)); console.log(JSON.stringify({ passed: checks.length, output }));
} catch (error) { console.error(error); if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error; }
finally { await browser.close(); if (!profile.startsWith(path.resolve(tmpdir()) + path.sep) || !path.basename(profile).startsWith('annotator-rails-')) throw new Error('Unexpected test profile'); await rm(profile, { recursive: true, force: true }); }
