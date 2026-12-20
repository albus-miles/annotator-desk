import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { normalizeGrid, gridSegments, gridInstruction } from '../src/grid.js';

assert.equal(normalizeGrid({ columns: 1, rows: 1 }), null);
assert.deepEqual(normalizeGrid({ columns: Infinity, rows: -8 }), { columns: 24, rows: 1 });
assert.equal(gridSegments({ x: 10, y: 20, width: 400, height: 200 }, { columns: 4, rows: 2 }).length, 4);
assert(gridInstruction({ columns: 4, rows: 1 }).includes('4 equal-width columns'));
const deviceScale = process.argv.includes('--dpr=1') ? 1 : 2;
const root = path.resolve('.'), output = path.resolve(`output/playwright/grid-zoom/dpr-${deviceScale}`);
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'annotator-grid-'));
const browser = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true,
  viewport: { width: 1440, height: 1100 }, deviceScaleFactor: deviceScale,
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
browser.setDefaultTimeout(15000);
let page; const errors = [], checks = [], quality = [];
function pass(text) { checks.push(text); console.log('PASS ' + text); }
try {
  let worker = browser.serviceWorkers()[0]; if (!worker) worker = await browser.waitForEvent('serviceworker');
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  page = await browser.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  const listId = await page.evaluate(async () => {
    const db = await import('../src/db.js'), list = await db.createSession('Four-day weekly view');
    const shots = [];
    for (const [id, width, height] of [['grid-a', 1420, 800], ['grid-b', 1000, 650]]) {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#eef3ff'; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#123'; ctx.font = '24px sans-serif'; ctx.fillText('Calendar layout reference', 40, 50);
      shots.push({ id, originalBlob: await new Promise(resolve => canvas.toBlob(resolve)), width, height,
        pageTitle: id, url: `https://example.com/${id}`, capturedAt: new Date().toISOString() });
    }
    await db.saveCapture({ ...shots[0], id: 'grid-capture', sessionId: list.id, initialScreenshots: shots });
    return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=grid-capture`); await page.locator('#canvasLoading').waitFor({ state: 'hidden' });
  const canvas = page.locator('#annotationCanvas'), overlay = page.locator('.annotation-overlay'), stage = page.locator('#canvasStage');
  const cards = page.locator('#regionList .region-card'), button = name => page.getByRole('button', { name, exact: true });
  async function drag(x1, y1, x2, y2) {
    const bounds = await canvas.boundingBox(), dimensions = await canvas.evaluate(el => [el.width, el.height]);
    const point = (x, y) => [bounds.x + x / dimensions[0] * bounds.width, bounds.y + y / dimensions[1] * bounds.height];
    await page.mouse.move(...point(x1, y1)); await page.mouse.down(); await page.mouse.move(...point(x2, y2), { steps: 4 }); await page.mouse.up();
  }
  async function history(name, dividers) { await button(name).click(); await page.waitForFunction(n => document.querySelectorAll('.grid-divider').length === n && !document.querySelector('#editorApp').inert, dividers); }
  await drag(100, 150, 1100, 550);
  await page.getByRole('button', { name: 'Split box 1 into 4 columns', exact: true }).click();
  assert.equal(await overlay.locator('.grid-divider').count(), 3); assert.equal(await cards.count(), 1);
  await page.getByRole('spinbutton', { name: 'Rows for box 1', exact: true }).fill('2');
  await page.getByRole('spinbutton', { name: 'Rows for box 1', exact: true }).press('Tab');
  assert.equal(await overlay.locator('.grid-divider').count(), 4);
  const rows = page.getByRole('spinbutton', { name: 'Rows for box 1', exact: true });
  await rows.focus(); await rows.press('ArrowUp'); assert.equal(await rows.inputValue(), '3'); assert(await rows.evaluate(el => el === document.activeElement));
  await rows.press('ArrowDown'); assert.equal(await rows.inputValue(), '2');
  await rows.fill('25'); await rows.press('Tab'); assert.equal(await rows.inputValue(), '2');
  await button('Clear grid').click(); assert.equal(await overlay.locator('.grid-divider').count(), 0);
  await history('Undo', 4); await history('Redo', 0); await history('Undo', 4);
  await button('Add to List').click(); await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await cards.first().locator('textarea').fill('Weekly view, showing four days at a time.');
  pass('One-click four columns, row count/keyboard editing, bounds validation, clear/Undo/Redo and text-free grid validation');

  // Deselect to sample a divider away from badges, handles and row intersections.
  await button('Select').click(); await drag(20, 700, 20, 700);
  async function measureSharpness(label) {
    const scale = Number(await canvas.getAttribute('data-view-scale'));
    async function captureStroke(imageX) {
      await stage.evaluate((el, point) => { const c = document.querySelector('#annotationCanvas'); el.scrollLeft = parseFloat(c.style.left) + point.x * point.scale - el.clientWidth / 2; el.scrollTop = parseFloat(c.style.top) + 310 * point.scale - el.clientHeight / 2; }, { x: imageX, scale });
      const rect = await canvas.boundingBox(), x = rect.x + imageX * scale, y = rect.y + 310 * scale;
      const screenshot = await page.screenshot({ clip: { x: Math.floor(x - 8), y: Math.floor(y - 16), width: 16, height: 32 } });
      const metrics = await page.evaluate(async bytes => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
      const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close();
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let pixels = 0;
      for (let y = 0; y < c.height; y++) {
        let count = 0;
        for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (data[i] > 200 && data[i + 1] < 140 && data[i + 2] < 150) count++; }
        pixels = Math.max(pixels, count);
      }
      return { pixels, width: c.width };
      }, [...screenshot]);
      await writeFile(path.join(output, `${imageX === 350 ? 'divider' : 'border'}-${label}.png`), screenshot);
      return metrics;
    }
    const metrics = await captureStroke(350), border = await captureStroke(100);
    assert(metrics.pixels >= 2 * deviceScale - 1 && metrics.pixels <= 2 * deviceScale + 1, `${label}: divider is ${metrics.pixels} device pixels at DPR ${deviceScale}`);
    assert(border.pixels >= 2.5 * deviceScale - 1 && border.pixels <= 2.5 * deviceScale + 1, `${label}: border is ${border.pixels} device pixels at DPR ${deviceScale}`);
    assert.equal(await overlay.locator('.grid-divider').first().getAttribute('vector-effect'), 'non-scaling-stroke');
    assert.equal(await canvas.evaluate(el => el.width), 1420);
    assert.equal(await overlay.getAttribute('viewBox'), '0 0 1420 800');
    quality.push({ label, scale, ...metrics, borderPixels: border.pixels });
  }
  await measureSharpness('70-percent');
  await page.locator('#viewMode').selectOption('actual'); await measureSharpness('100-percent');
  for (let i = 0; i < 3; i++) await button('Zoom in').click(); await measureSharpness('195-percent');
  for (let i = 0; i < 4; i++) await button('Zoom in').click(); await measureSharpness('400-percent');
  pass(`Real rendered SVG borders/dividers retain crisp constant stroke widths at 70%, 100%, 195% and 400% zoom on DPR ${deviceScale}`);
  await page.locator('#viewMode').selectOption('fit');
  await button('Select').click(); await drag(200, 250, 200, 250);
  await drag(1100, 550, 1200, 650);
  const firstLines = await overlay.locator('.grid-divider').evaluateAll(lines => lines.map(line => [line.getAttribute('x1'), line.getAttribute('y1'), line.getAttribute('x2'), line.getAttribute('y2')].map(Number)));
  assert(Math.abs(firstLines[0][0] - 375) < 2); assert(Math.abs(firstLines[3][1] - 400) < 2);
  await cards.first().getByRole('button', { name: 'Apply elsewhere', exact: true }).click();
  await page.getByRole('tab', { name: 'Screenshot 2', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#editorApp').inert && document.querySelector('#annotationCanvas').width === 1000);
  await drag(100, 100, 600, 400); assert.equal(await overlay.locator('.grid-divider').count(), 4);
  await button('Select').click(); await button('Move').click(); await drag(50, 450, 250, 550); await drag(700, 50, 950, 350);
  await page.getByRole('button', { name: 'Split box 3 into 4 columns', exact: true }).click();
  assert.equal(await overlay.locator('[data-group-id="region-3"] .grid-divider').count(), 3);
  assert.equal(await overlay.locator('[data-group-id="region-3"]').count(), 2);
  await button('Remove').click(); await drag(50, 560, 150, 630);
  await page.screenshot({ path: path.join(output, 'grid-move-vector-editor.png') });
  pass('Grid follows resized geometry and Apply elsewhere across images; Move grid appears only in its destination');
  await button('Add to List').click(); await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('#nextActionOverlay').waitFor();
  const result = await page.evaluate(async id => {
    const db = await import('../src/db.js'), [note] = await db.listNotes(id), list = await db.getSession(id), exporter = await import('../src/export.js');
    const archive = await exporter.buildListArchive(list, [note]), bytes = new Uint8Array(await archive.blob.arrayBuffer()), view = new DataView(bytes.buffer);
    const entries = {}; let offset = 0;
    while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
      const length = view.getUint32(offset + 18, true), nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true);
      const start = offset + 30, dataStart = start + nameLength + extraLength;
      entries[new TextDecoder().decode(bytes.slice(start, start + nameLength))] = bytes.slice(dataStart, dataStart + length); offset = dataStart + length;
    }
    const sample = async (blob, x, y) => {
      const bitmap = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
      const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close();
      return { color: [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3), size: [c.width, c.height] };
    };
    return { comments: note.comments, shapes: note.annotations, summary: exporter.reviewSummary(list, [note], 'grid.zip'),
      manifest: JSON.parse(new TextDecoder().decode(entries['manifest.json'])),
      original: await sample(note.screenshots[0].annotatedBlob, 375, 300),
      focus: await sample(new Blob([entries['screenshots/item-01-reference.png']], { type: 'image/png' }), 375, 300),
      moveGrid: await sample(new Blob([entries['screenshots/item-03-move.png']], { type: 'image/png' }), 762, 150),
      moveSource: await sample(new Blob([entries['screenshots/item-03-move.png']], { type: 'image/png' }), 100, 500) };
  }, listId);
  await writeFile(path.join(output, 'export-result.json'), JSON.stringify(result, null, 2));
  assert.equal(result.shapes.length, 5); assert.equal(result.comments.length, 4);
  assert.deepEqual(result.comments[0].options.grid, { columns: 4, rows: 2 }); assert.deepEqual(result.comments[1].options.grid, { columns: 4, rows: 2 });
  assert.deepEqual(result.comments[2].options.grid, { columns: 4, rows: 1 });
  assert(result.summary.includes('Weekly view, showing four days at a time.')); assert(result.summary.includes('4 equal-width columns and 2 equal-height rows'));
  assert.deepEqual(result.original.size, [1420, 800]); assert.deepEqual(result.focus.size, [1420, 800]);
  for (const ref of [result.original, result.focus]) assert(ref.color[0] > 220 && ref.color[1] < 100);
  assert(result.moveGrid.color[2] > 220 && result.moveGrid.color[0] < 150); assert.deepEqual(result.moveSource.color, [238, 243, 255]);
  assert.equal(result.manifest.items[0].references[0].grids[0].columns, 4);
  assert(Math.abs(result.manifest.items[0].references[0].grids[0].width - 1100) < 2);
  assert.deepEqual(errors, []); pass('Saved counts, original-resolution annotated PNGs, focused grid references, Move source protection, manifest and concise clipboard output');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, quality, result }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, quality, output }));
} catch (error) { console.error(error); if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error; }
finally { await browser.close(); if (!profile.startsWith(path.resolve(tmpdir()) + path.sep) || !path.basename(profile).startsWith('annotator-grid-')) throw new Error('Unexpected test profile'); await rm(profile, { recursive: true, force: true }); }
