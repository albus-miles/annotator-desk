import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

export async function checkExamples(browser, url, output) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    hasTouch: true,
    acceptDownloads: true,
  });
  const errors = [],
    requests = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 200));
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async write(items) {
          if (window.deny) throw Error('Unavailable');
          window.png = await items[0].getType('image/png');
        },
        async writeText(text) {
          window.text = text;
        },
      },
    });
  });
  const click = (id) => page.locator(id).first().click();
  const mode = (view) => click('[data-view="' + view + '"]');
  const scene = page.frameLocator('#stage iframe');
  const waitForImage = async () => {
    await page.locator('#stage img').evaluate((el) => el.decode());
    assert(await page.locator('#stage img').evaluate((el) => el.naturalWidth > 700));
  };
  const download = async (selector) => {
    const pending = page.waitForEvent('download');
    await click(selector);
    const item = await pending;
    return { name: item.suggestedFilename(), bytes: await readFile(await item.path()) };
  };
  const sizes = [1440, 1080, 875, 810, 765, 615, 425, 390, 360, 320];
  try {
    await page.goto(new URL('examples.html#field', url).href);
    await scene.locator('canvas,p').first().waitFor();
    assert.equal(await page.locator('#cases a').count(), 6);
    for (const width of sizes) {
      await page.setViewportSize({ width, height: width < 600 ? 836 : 960 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        0,
        'Example width ' + width,
      );
      if ([1440, 390].includes(width)) {
        await page.waitForTimeout(140);
        await page.screenshot({ path: path.join(output, 'examples-' + width + '.png'), fullPage: true });
      }
    }
    await page.setViewportSize({ width: 1370, height: 960 });
    for (const name of ['field', 'alloy', 'survey', 'tone', 'orbit', 'trace']) {
      await click('#cases a[href="#' + name + '"]');
      await page.waitForFunction(
        (id) => document.getElementById('save').download === id + '-context.png',
        name,
      );
      await scene.locator('canvas,p').first().waitFor();
      await mode('starter');
      await page.locator('#stage iframe[src*="starter"]').waitFor();
      await scene.locator('canvas,p').first().waitFor();
      await mode('context');
      await waitForImage();
      await page.evaluate(() => {
        window.png = null;
      });
      await click('#copy');
      await page.waitForFunction(() => window.png?.size);
      const context = await download('#save');
      assert.equal(context.name, name + '-context.png');
      assert.equal(context.bytes.length, await page.evaluate(() => window.png.size));
      assert(
        context.bytes.equals(
          await readFile(path.resolve(import.meta.dirname, '../docs/examples', name, 'context.png')),
        ),
      );
      await click('#share');
      assert.equal(await page.evaluate(() => window.text), new URL('examples.html#' + name, url).href);
      await click('summary');
      const source = await download('#source');
      assert.equal(source.name, name + '.html');
      assert(!/https?:\/\/|file:\/\/\/|<script\s+src/i.test(source.bytes.toString()));
      await click('summary');
      await mode('result');
      await page.locator('#stage iframe[src*="result"]').waitFor();
      await scene.locator('canvas,p').first().waitFor();
      if (name === 'tone') {
        await page.selectOption('#layout', '2');
        assert.equal(await page.locator('#stage iframe').getAttribute('width'), '420');
        await scene.getByRole('button', { name: /Copy CSS/ }).waitFor();
      }
      if (name === 'alloy') {
        await click('#motion');
        assert.match(await page.locator('#stage iframe').getAttribute('src'), /\?at=/);
        await click('#motion');
        assert.doesNotMatch(await page.locator('#stage iframe').getAttribute('src'), /\?at=/);
      }
    }
    await page.evaluate(() => {
      window.deny = true;
    });
    await click('#copy');
    await page.waitForFunction(() => document.getElementById('feedback').textContent.includes('Save PNG'));
    await page.goto(new URL('examples.html#unsupported', url).href);
    await page.locator('#stage iframe[src*="field"]').waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('#stage iframe[src*="?at="]').waitFor();
    assert(requests.every((uri) => new URL(uri).origin === new URL(url).origin));
    assert.deepEqual(errors, []);
    console.log(
      'PASS six examples, ten widths, source downloads, byte-identical PNGs, clipboard fallback and direct links',
    );
  } catch (e) {
    await page.screenshot({ path: path.join(output, 'examples-error.png'), fullPage: true });
    if (errors.length) console.error(errors.slice(0, 3));
    throw e;
  } finally {
    await page.close();
  }
}
