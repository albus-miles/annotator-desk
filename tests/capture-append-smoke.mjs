import { chromium } from "playwright";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root = resolve(process.argv[2] || ".");
const output = resolve("output/playwright/capture-append");
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "annotator-append-"));
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium", headless: true, viewport: { width: 1440, height: 960 },
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
});
context.setDefaultTimeout(15000);
const errors = [];
context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  const editor = await context.newPage();
  await editor.goto(`${origin}/pages/queue.html`);
  const fixture = await editor.evaluate(async () => {
    const { createSession, saveCapture } = await import(chrome.runtime.getURL("src/db.js"));
    const list = await createSession("Append capture");
    const canvas = document.createElement("canvas"); canvas.width = 1000; canvas.height = 650;
    const ctx = canvas.getContext("2d"); ctx.fillStyle = "#e0eaff"; ctx.fillRect(0, 0, 1000, 650);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    await saveCapture({ id: "append-original", sessionId: list.id, originalBlob: blob, pageTitle: "First page", url: "https://example.com/first", capturedAt: new Date().toISOString() });
    ctx.fillStyle = "#d5f2d0"; ctx.fillRect(0, 0, 1000, 650);
    return { image: canvas.toDataURL(), sessionId: list.id };
  });
  await editor.goto(`${origin}/pages/editor.html?capture=append-original`);
  await editor.locator("#canvasLoading").waitFor({ state: "hidden" });
  await editor.bringToFront();
  await editor.waitForFunction(async () => {
    const { getSetting } = await import(chrome.runtime.getURL("src/db.js"));
    return (await getSetting("activeCaptureEditor"))?.captureId === "append-original";
  });
  const canvas = editor.locator("#annotationCanvas");
  async function drag(page, x1, y1, x2, y2) {
    const box = await page.locator("#annotationCanvas").boundingBox();
    await page.mouse.move(box.x + x1, box.y + y1); await page.mouse.down();
    await page.mouse.move(box.x + x2, box.y + y2, { steps: 8 }); await page.mouse.up();
  }
  await editor.getByRole("button", { name: "Move", exact: true }).click();
  await drag(editor, 80, 100, 240, 210);
  const other = await context.newPage();
  await other.setContent("<h1>Another page</h1>");
  await other.bringToFront();
  const source = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return { id: tab.id, windowId: tab.windowId, title: "Another page", url: "https://example.com/another" };
  });
  // Exercise the same handler used by the toolbar/shortcut. Only the OS capture and
  // activeTab-gated metadata reads are substituted; storage, routing and tab activation are real.
  async function capture(forceNew = false) {
    await worker.evaluate(({ source, image }) => {
      globalThis.testRealCapture = chrome.tabs.captureVisibleTab;
      globalThis.testRealMetadata = chrome.scripting.executeScript;
      chrome.tabs.captureVisibleTab = async () => image;
      chrome.scripting.executeScript = async () => [{ result: { pageTitle: source.title, url: source.url } }];
    }, { source, image: fixture.image });
    try {
      await editor.evaluate((forceNew) => chrome.runtime.sendMessage({ type: 'capture-active-tab', forceNew }), forceNew);
    } finally {
      await worker.evaluate(() => {
        chrome.tabs.captureVisibleTab = globalThis.testRealCapture;
        chrome.scripting.executeScript = globalThis.testRealMetadata;
        delete globalThis.testRealCapture; delete globalThis.testRealMetadata;
      });
    }
  }
  await capture();
  assert.equal(context.pages().filter((page) => page.url().includes("editor.html?capture=")).length, 1);
  await editor.getByRole("tab", { name: "Screenshot 2", exact: true }).waitFor();
  assert((await editor.locator("#moveHint").textContent()).includes("from Screenshot 1"));
  assert.equal(await editor.locator("#pageTitle").textContent(), "Another page");
  assert.equal(await editor.locator("#pageUrl").textContent(), "https://example.com/another");
  assert.equal(await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id), await editor.evaluate(async () => (await chrome.tabs.getCurrent()).id));
  await drag(editor, 480, 300, 700, 440);
  assert.equal(await editor.locator("#regionList textarea").count(), 1);
  // Right-click the blank strip and an existing thumbnail; both expose Paste screenshot.
  const strip = editor.locator("#screenshotStrip");
  const stripBounds = await strip.boundingBox();
  await editor.mouse.click(stripBounds.x + stripBounds.width / 2, stripBounds.y + 20);
  assert(await strip.evaluate((el) => el === document.activeElement));
  await editor.mouse.click(stripBounds.x + stripBounds.width / 2, stripBounds.y + 20, { button: "right" });
  await editor.getByRole("menuitem", { name: "Paste screenshot" }).waitFor();
  await editor.keyboard.press("Escape");
  assert.equal(await editor.locator("#screenshotPasteMenu").isVisible(), false);
  await editor.getByRole("tab", { name: "Screenshot 1", exact: true }).click({ button: "right" });
  await editor.evaluate((image) => {
    window.pasteReads = 0;
    Object.defineProperty(navigator.clipboard, "read", { configurable: true, value: async () => {
      window.pasteReads++;
      const blob = await (await fetch(image)).blob();
      return [{ types: ["image/png"], getType: async () => blob }];
    }});
  }, fixture.image);
  await editor.screenshot({ path: join(output, "strip-paste-menu.png"), fullPage: true });
  await editor.getByRole("menuitem", { name: "Paste screenshot" }).click();
  await editor.getByRole("tab", { name: "Screenshot 3", exact: true }).waitFor();
  assert.equal(await editor.evaluate(() => window.pasteReads), 1);
  // A paste event targeted at the strip adds an image once (same path used by Ctrl+V).
  await strip.focus();
  await strip.evaluate(async (el, image) => {
    const blob = await (await fetch(image)).blob();
    const data = new DataTransfer(); data.items.add(new File([blob], "pasted.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }, fixture.image);
  await editor.getByRole("tab", { name: "Screenshot 4", exact: true }).waitFor();
  await editor.screenshot({ path: join(output, "captured-and-pasted.png"), fullPage: true });
  await editor.getByRole("button", { name: "Add to List", exact: true }).click();
  await editor.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await editor.getByRole("heading", { name: "Added to Append capture" }).waitFor();
  const saved = await editor.evaluate(async (id) => {
    const { listNotes, getCapture } = await import(chrome.runtime.getURL("src/db.js"));
    const [note] = await listNotes(id);
    return { count: note.screenshots.length, source: note.comments[0].move.source.screenshotId, destination: note.comments[0].move.destination.screenshotId, pendingCapturedImage: Boolean(await getCapture(note.screenshots[1].id)) };
  }, fixture.sessionId);
  assert.equal(saved.count, 4); assert.notEqual(saved.source, saved.destination); assert.equal(saved.pendingCapturedImage, false);
  // Saved editors reject append, so the capture gets its own editor.
  await other.bringToFront();
  const newPage = context.waitForEvent("page");
  await capture();
  const fresh = await newPage;
  await fresh.locator("#canvasLoading").waitFor({ state: "hidden" });
  assert.equal(await fresh.getByRole("tab").count(), 1);
  await fresh.bringToFront();
  await fresh.waitForFunction(async () => {
    const { getSetting } = await import(chrome.runtime.getURL("src/db.js"));
    return (await getSetting("activeCaptureEditor"))?.captureId === new URL(location.href).searchParams.get('capture');
  });
  // Explicit new annotation bypasses an available editor.
  await other.bringToFront();
  const forcedPage = context.waitForEvent("page");
  await capture(true);
  const forced = await forcedPage;
  await forced.locator("#canvasLoading").waitFor({ state: "hidden" });
  assert.equal(await fresh.getByRole("tab").count(), 1);
  await forced.bringToFront();
  await forced.waitForFunction(async () => {
    const { getSetting } = await import(chrome.runtime.getURL("src/db.js"));
    return (await getSetting("activeCaptureEditor"))?.captureId === new URL(location.href).searchParams.get('capture');
  });
  await forced.close();
  await other.bringToFront();
  const fallbackPage = context.waitForEvent("page");
  await capture();
  const fallback = await fallbackPage;
  await fallback.locator("#canvasLoading").waitFor({ state: "hidden" });
  assert.equal(await fallback.getByRole("tab").count(), 1);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks: ["capture routing into existing editor", "pending cross-page Move preserved", "source page metadata", "editor activation", "right-click paste on strip and thumbnails", "keyboard-paste target", "capture cleanup after save", "saved/closed editor fallback", "explicit new annotation"], output }, null, 2));
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
