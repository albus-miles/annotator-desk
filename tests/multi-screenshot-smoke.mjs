import { chromium } from "playwright";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const extensionPath = resolve(process.argv[2] || ".");
const outputPath = resolve(process.argv[3] || "output/playwright/multiple-screenshots");
await mkdir(outputPath, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "annotator-multiple-"));
const browser = await chromium.launchPersistentContext(profile, {
  headless: true, channel: "chromium", viewport: { width: 1440, height: 960 }, acceptDownloads: true,
  downloadsPath: join(outputPath, "downloads"),
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`]
});
const errors = [];
browser.setDefaultTimeout(10000);
browser.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
try {
  let [worker] = browser.serviceWorkers();
  if (!worker) worker = await browser.waitForEvent("serviceworker");
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await browser.newPage();
  await page.goto(`${origin}/pages/queue.html`);
  const seed = await page.evaluate(async () => {
    const { createSession, saveCapture } = await import(chrome.runtime.getURL("src/db.js"));
    const session = await createSession("Multiple screenshots");
    async function image(width, height, color, title) {
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = color; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#223344"; ctx.font = "bold 28px sans-serif";
      ctx.fillText(title, 30, height - 40);
      return new Promise((resolve) => canvas.toBlob(resolve));
    }
    const first = await image(1000, 650, "#e0eaff", "Original page");
    const second = await image(800, 550, "#ffe0b0", "Destination page");
    const third = await image(600, 400, "#c5f0d0", "Pasted page");
    const id = "multi-capture";
    await saveCapture({ id, sessionId: session.id, originalBlob: first, capturedAt: new Date().toISOString(), pageTitle: "Original page", url: "https://example.com/original" });
    return { id, sessionId: session.id, second: Array.from(new Uint8Array(await second.arrayBuffer())), third: Array.from(new Uint8Array(await third.arrayBuffer())) };
  });
  await page.goto(`${origin}/pages/editor.html?capture=${seed.id}`);
  await page.locator("#canvasLoading").waitFor({ state: "hidden" });
  const canvas = page.locator("#annotationCanvas");
  const tool = (name) => page.getByRole("button", { name, exact: true });
  async function drag(x1, y1, x2, y2) {
    const bounds = await canvas.boundingBox();
    const dimensions = await canvas.evaluate((el) => ({ width: el.width, height: el.height }));
    const point = (x, y) => [bounds.x + x / dimensions.width * bounds.width, bounds.y + y / dimensions.height * bounds.height];
    await page.mouse.move(...point(x1, y1));
    await page.mouse.down();
    await page.mouse.move(...point(x2, y2), { steps: 8 });
    await page.mouse.up();
  }
  async function shot(number) {
    const tab = page.getByRole("tab", { name: `Screenshot ${number}`, exact: true });
    await tab.click();
    await page.waitForFunction((label) => document.querySelector(`[role="tab"][aria-label="${label}"]`)?.getAttribute("aria-selected") === "true", `Screenshot ${number}`);
  }
  await tool("Move").click();
  await drag(100, 110, 280, 210);
  await tool("Add to List").click();
  assert.equal(await page.locator("#addDialog").isVisible(), false, "A pending source must not be silently discarded on save.");
  await page.locator("#screenshotFiles").setInputFiles({ name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("invalid image") });
  await page.waitForFunction(() => document.querySelector('#screenshotFiles').value === '' && !document.querySelector('#editorApp').inert);
  assert.equal(await page.getByRole("tab").count(), 1);
  await page.locator("#screenshotFiles").setInputFiles({ name: "destination.png", mimeType: "image/png", buffer: Buffer.from(seed.second) });
  await page.getByRole("tab", { name: "Screenshot 2", exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width === 800);
  assert((await page.locator("#moveHint").textContent()).includes("from Screenshot 1"));
  await drag(450, 300, 680, 410);
  assert.equal(await page.locator(".move-kind").first().textContent(), "Move pair");
  await tool("Redraw source").click();
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width === 1000);
  await drag(120, 130, 300, 220);
  await shot(2);
  await tool("Remove").click();
  await drag(30, 40, 230, 100);
  assert.equal(await page.locator(".move-kind").nth(1).textContent(), "Remove item");
  await tool("Undo").click();
  await page.waitForFunction(() => document.querySelectorAll('#regionList textarea').length === 1);
  await tool("Redo").click();
  await page.waitForFunction(() => document.querySelectorAll('#regionList textarea').length === 2);
  // Cropping one screenshot must preserve the pair's source on the other image.
  await tool("Crop").click();
  await drag(10, 10, 760, 510);
  await tool("Apply crop").click();
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width < 800);
  await tool("Undo").click();
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width === 800);
  await shot(1);
  await tool("Box").click();
  await drag(600, 150, 820, 220);
  await tool("Add to List").click();
  assert.equal(await page.locator('#regionList textarea[aria-invalid="true"]').count(), 1, "Regular boxes still require instructions.");
  await page.locator("#regionList textarea").nth(2).fill("Align the heading with the cards.");
  // Paste adds an image, and Exact size can target that different image.
  await tool("Select").click(); // Start a separate Move instead of converting the just-drawn Box.
  await tool("Move").click();
  await drag(100, 350, 260, 450);
  await page.evaluate((bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "pasted.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, seed.third);
  await page.waitForFunction(() => document.querySelector('#annotationCanvas').width === 600);
  await tool("Exact size").click();
  await drag(180, 350, 400, 220);
  assert.equal(await page.locator("#regionList textarea").count(), 4);
  await page.screenshot({ path: join(outputPath, "cross-screenshot-editor.png"), fullPage: true });
  await shot(2);
  await tool("Remove").click();
  await page.screenshot({ path: join(outputPath, "remove-tool-editor.png"), fullPage: true });
  await tool("Add to List").click();
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("heading", { name: "Added to Multiple screenshots" }).waitFor();
  const result = await page.evaluate(async (sessionId) => {
    const { listNotes, getSession } = await import(chrome.runtime.getURL("src/db.js"));
    const { buildListArchive, reviewSummary } = await import(chrome.runtime.getURL("src/export.js"));
    const notes = await listNotes(sessionId);
    const list = await getSession(sessionId);
    const archive = await buildListArchive(list, notes);
    return { notes: notes.map(({ comments, annotations, screenshots }) => ({ comments, annotations, screenshots: screenshots.map(({ id, width, height }) => ({ id, width, height })) })), bytes: Array.from(new Uint8Array(await archive.blob.arrayBuffer())), summary: reviewSummary(list, notes, "test.zip") };
  }, seed.sessionId);
  const note = result.notes[0];
  assert.equal(note.screenshots.length, 3);
  assert.deepEqual(note.comments.map((c) => c.type), ["move", "remove", "region", "move"]);
  assert.equal(note.comments[0].text, ""); assert.equal(note.comments[1].text, "");
  assert.equal(note.comments[0].move.source.screenshotId, note.screenshots[0].id);
  assert.equal(note.comments[0].move.destination.screenshotId, note.screenshots[1].id);
  assert.equal(note.comments[3].move.destination.screenshotId, note.screenshots[2].id);
  assert.equal(note.comments[3].move.source.width, note.comments[3].move.destination.width);
  assert.equal(note.comments[3].move.source.height, note.comments[3].move.destination.height);
  assert(result.summary.includes("Source: Screenshot 1; destination: Screenshot 2."));
  assert(result.summary.includes("Item 2 - Remove the item inside the marked box."));
  assert(result.summary.includes("screenshots/item-02-remove.png"));
  assert(result.summary.startsWith("Item 1 - "));
  assert.equal(result.summary.match(/^Item \d+ - /gm).length, 4);
  const zipPath = join(outputPath, "multi-screenshot.zip");
  await writeFile(zipPath, Buffer.from(result.bytes));
  const extracted = await mkdtemp(join(outputPath, "package-"));
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replaceAll("'", "''")}','${extracted.replaceAll("'", "''")}')`], { windowsHide: true });
  const entries = (await readdir(extracted, { recursive: true })).map((p) => p.replaceAll("\\", "/"));
  for (const file of ["item-01-select.png", "item-01-destination.png", "item-02-remove.png", "item-03-reference.png", "item-04-select.png", "item-04-destination.png", "001-screenshot-3-annotation.png"]) assert(entries.includes(`screenshots/${file}`), file);
  assert(!entries.includes("screenshots/item-01-move.png"), "Different screenshots always need separate references.");
  const manifest = JSON.parse(await readFile(join(extracted, "manifest.json"), "utf8"));
  assert.equal(manifest.schemaVersion, 9);
  assert.equal(manifest.items[0].references[1].screenshotId, note.screenshots[1].id);
  for (const [file, expected, point] of [
    ["item-01-select.png", [224, 234, 255], [150, 150]],
    ["item-01-destination.png", [255, 224, 176], [500, 340]],
    ["item-02-remove.png", [255, 224, 176], [70, 55]],
    ["item-04-destination.png", [197, 240, 208], [380, 230]]
  ]) {
    const bytes = [...await readFile(join(extracted, "screenshots", file))];
    const pixels = await page.evaluate(async ({ bytes, point }) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
      const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d"); ctx.drawImage(bitmap, 0, 0); bitmap.close();
      return { inside: [...ctx.getImageData(...point, 1, 1).data].slice(0, 3), outside: ctx.getImageData(5, 5, 1, 1).data[0] };
    }, { bytes, point });
    assert.deepEqual(pixels.inside, expected, `${file} must use its own screenshot and leave the box clear.`);
    assert(pixels.outside < expected[0] * 0.6, `${file} must dim the surrounding image.`);
  }
  let copied = "";
  await page.exposeFunction("recordSummary", (value) => { copied = value; });
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: (value) => window.recordSummary(value) }));
  const closed = page.waitForEvent("close");
  await tool("Complete list").click();
  await closed;
  assert(copied.includes("Remove the item inside the marked box."));
  assert(copied.includes("Screenshot 3"));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks: ["file import and clipboard images", "invalid image recovery", "cross-screenshot Move and source redraw", "Remove without text", "regular-box validation", "crop/undo isolation", "Exact size across screenshots", "correct source pixels and dimmed exports", "manifest and clipboard instructions", "complete list"], preview: extracted, output: outputPath }, null, 2));
} catch (error) {
  console.error(error);
  const current = browser.pages().find((page) => page.url().includes('editor.html'));
  if (current) {
    await current.screenshot({ path: join(outputPath, 'failure.png'), fullPage: true, timeout: 5000 }).catch(() => {});
    console.error(await current.locator('#toast').textContent(), errors);
  }
  throw error;
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
