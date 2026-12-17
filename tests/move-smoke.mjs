import { chromium } from "playwright";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const extensionPath = resolve(process.argv[2] || ".");
const outputPath = resolve(process.argv[3] || "output/playwright/move-smoke");
const profilePath = await mkdtemp(join(tmpdir(), "annotator-move-playwright-"));
await mkdir(outputPath, { recursive: true });
const context = await chromium.launchPersistentContext(profilePath, {
  headless: true, channel: "chromium",
  viewport: { width: 1440, height: 960 },
  acceptDownloads: true,
  downloadsPath: join(outputPath, "downloads"),
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`]
});
const errors = [];
context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionOrigin = `chrome-extension://${new URL(worker.url()).host}`;
  const seedPage = await context.newPage();
  await seedPage.goto(`${extensionOrigin}/pages/queue.html`);
  await seedPage.waitForLoadState("domcontentloaded");
  const captureId = await seedPage.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("annotator", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("captures", { keyPath: "id" });
        db.createObjectStore("sessions", { keyPath: "id" });
        db.createObjectStore("notes", { keyPath: "id" });
        db.createObjectStore("settings", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1000; canvas.height = 650;
    const paint = canvas.getContext("2d");
    paint.fillStyle = "#eef2f8"; paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.fillStyle = "#1b2948"; paint.font = "700 42px sans-serif"; paint.fillText("Move tool smoke test", 65, 80);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const now = new Date().toISOString();
    const sessionId = "move-smoke-list";
    const id = `capture-move-${Date.now()}`;
    await new Promise((resolve, reject) => {
      const tx = database.transaction(["captures", "sessions", "settings"], "readwrite");
      tx.objectStore("sessions").put({ id: sessionId, name: "Move tool", createdAt: now, updatedAt: now });
      tx.objectStore("settings").put({ key: "activeSessionId", value: sessionId });
      tx.objectStore("captures").put({ id, sessionId, originalBlob: blob, capturedAt: now, pageTitle: "Move smoke", url: "https://example.com/move", viewport: { width: 1000, height: 650 }, scroll: { x: 0, y: 0 }, devicePixelRatio: 1 });
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    database.close();
    return id;
  });
  await seedPage.close();

  const editor = await context.newPage();
  await editor.goto(`${extensionOrigin}/pages/editor.html?capture=${captureId}`);
  await editor.locator("#canvasLoading").waitFor({ state: "hidden" });
  const canvas = editor.locator("#annotationCanvas");
  const bounds = await canvas.boundingBox();
  assert(bounds, "Annotation canvas missing.");
  const layoutBounds = async () => Promise.all([
    canvas.boundingBox(),
    editor.locator('.annotation-toolbar').boundingBox(),
    editor.locator('.drawing-tools').boundingBox(),
    editor.locator('.note-panel').boundingBox()
  ]);
  const initialLayout = await layoutBounds();
  const drag = async (x1, y1, x2, y2) => {
    await editor.mouse.move(bounds.x + x1, bounds.y + y1);
    await editor.mouse.down();
    await editor.mouse.move(bounds.x + x2, bounds.y + y2, { steps: 8 });
    await editor.mouse.up();
  };

  await editor.getByRole("button", { name: "Move", exact: true }).click();
  assert.equal(await editor.getByRole("button", { name: "Move", exact: true }).getAttribute("aria-pressed"), "true");
  assert((await editor.locator("#moveHint").textContent()).includes("current location"));
  await drag(120, 120, 300, 230);
  assert((await editor.locator("#moveHint").textContent()).includes("where that item should go"));
  assert.equal(await editor.getByRole("button", { name: "Exact size" }).count(), 1);
  assert.deepEqual(await layoutBounds(), initialLayout, 'Showing Exact size must not move or resize the editor.');
  const actionBounds = await editor.getByRole('button', { name: 'Exact size' }).boundingBox();
  const hintBounds = await editor.locator('#moveHint').boundingBox();
  const toolbarBounds = initialLayout[1];
  assert(actionBounds.y >= toolbarBounds.y + toolbarBounds.height - 1, 'Exact size belongs below the toolbar.');
  assert(actionBounds.y + actionBounds.height <= bounds.y, 'Exact size must stay above the screenshot.');
  assert(actionBounds.x >= hintBounds.x + hintBounds.width, 'Exact size must sit beside the hint.');
  await editor.screenshot({ path: join(outputPath, 'exact-size-placement.png'), fullPage: true });
  await editor.getByRole("button", { name: "Exact size" }).click();
  assert.deepEqual(await layoutBounds(), initialLayout, 'Hiding Exact size must not move or resize the editor.');
  assert((await editor.locator("#toast").textContent()).includes("Exact-size destination"));
  await drag(210, 175, 740, 430);
  assert.equal(await editor.locator("#regionList textarea").count(), 1);
  assert.equal(await editor.locator(".move-kind").textContent(), "Move pair");
  assert.equal(await editor.getByRole("button", { name: "Redraw source" }).count(), 1);
  assert.equal(await editor.getByRole("button", { name: "Redraw destination" }).count(), 1);

  await editor.getByRole("button", { name: "Redraw source" }).click();
  assert((await editor.locator("#moveHint").textContent()).includes("Redraw the source"));
  await drag(180, 150, 360, 280);
  await editor.getByRole("button", { name: "Redraw destination" }).click();
  await drag(650, 390, 880, 540);
  await editor.getByRole("button", { name: "Box", exact: true }).click();
  await drag(430, 130, 560, 230);
  assert.equal(await editor.locator("#regionList textarea").count(), 2);
  await editor.locator("#regionList textarea").nth(1).fill("Keep this area aligned with the surrounding content.");
  await editor.screenshot({ path: join(outputPath, "move-pair-editor.png"), fullPage: true });

  await editor.getByRole("button", { name: "Undo" }).click();
  await editor.getByRole("button", { name: "Redo" }).click();
  await editor.getByRole("button", { name: "Add to List" }).click();
  await editor.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await editor.getByRole("heading", { name: "Added to Move tool" }).waitFor();

  const saved = await editor.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("annotator", 1);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const note = await new Promise((resolve, reject) => {
      const request = db.transaction("notes", "readonly").objectStore("notes").getAll();
      request.onsuccess = () => resolve(request.result[0]); request.onerror = () => reject(request.error);
    });
    db.close();
    return note;
  });
  assert.equal(saved.annotations.filter((shape) => shape.moveRole === "source").length, 1);
  assert.equal(saved.annotations.filter((shape) => shape.moveRole === "destination").length, 1);
  assert.equal(saved.comments[0].type, "move");
  assert.equal(saved.comments[1].type, "region");
  assert.equal(saved.comments[0].text, "");
  assert(saved.comments[0].move.source.width > 0 && saved.comments[0].move.destination.width > 0);
  const archiveBytes = await editor.evaluate(async () => {
    const { buildListArchive } = await import(chrome.runtime.getURL("src/export.js"));
    const { listSessions, listNotes } = await import(chrome.runtime.getURL("src/db.js"));
    const list = (await listSessions())[0];
    const notes = await listNotes(list.id);
    const overlapSource = { type: "region", x: 160, y: 150, width: 260, height: 180, groupId: "overlap", moveRole: "source", treatment: "outline" };
    const overlapDestination = { type: "region", x: 280, y: 220, width: 240, height: 180, groupId: "overlap", moveRole: "destination", treatment: "outline" };
    const overlapNote = {
      ...notes[0],
      id: "overlap-export-test",
      comment: "Overlap test",
      comments: [{ number: 1, groupId: "overlap", text: "Overlap test", boxCount: 2, type: "move", move: { source: overlapSource, destination: overlapDestination } }],
      annotations: [overlapSource, overlapDestination]
    };
    const archive = await buildListArchive(list, [notes[0], overlapNote]);
    return Array.from(new Uint8Array(await archive.blob.arrayBuffer()));
  });
  const previewZip = join(outputPath, "focused-references-preview.zip");
  await writeFile(previewZip, Buffer.from(archiveBytes));
  const previewExtracted = join(outputPath, "focused-references-preview");
  await rm(previewExtracted, { recursive: true, force: true });
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${previewZip.replaceAll("'", "''")}','${previewExtracted.replaceAll("'", "''")}')`], { windowsHide: true });
  const previewEntries = await readdir(previewExtracted, { recursive: true });
  const normalizedEntries = previewEntries.map((entry) => entry.replaceAll("\\", "/"));
  assert(normalizedEntries.includes("screenshots/item-01-move.png"));
  assert(!normalizedEntries.includes("screenshots/item-01-select.png"));
  assert(!normalizedEntries.includes("screenshots/item-01-destination.png"));
  assert(normalizedEntries.includes("screenshots/item-02-reference.png"));
  assert(normalizedEntries.includes("screenshots/item-03-select.png"));
  assert(normalizedEntries.includes("screenshots/item-03-destination.png"));
  await editor.screenshot({ path: join(outputPath, "move-pair-redraw.png"), fullPage: true });
  let copiedSummary = "";
  await editor.exposeFunction("captureSummary", (value) => { copiedSummary = value; });
  await editor.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: (value) => window.captureSummary(value)
    });
  });
  const editorClosed = editor.waitForEvent("close");
  await editor.getByRole("button", { name: "Complete list" }).click();
  await editorClosed;
  assert(copiedSummary.includes("move reference: \""));
  assert(copiedSummary.includes("Item 1 - Move the contents of the source box to the destination box."));
  assert(copiedSummary.includes("screenshots/item-01-move.png"));
  assert(!copiedSummary.includes("screenshots/item-01-select.png"));
  assert(!copiedSummary.includes("screenshots/item-01-destination.png"));
  assert(copiedSummary.includes("Item 2 - Keep this area aligned with the surrounding content."));
  assert(copiedSummary.includes("screenshots/item-02-reference.png"));
  assert(copiedSummary.startsWith("Item 1 - "));
  assert(!copiedSummary.includes("Read START-HERE.md"));
  const packagePath = copiedSummary.match(/move reference: "([^"]+)"/)?.[1];
  assert(packagePath, "Clipboard summary did not include the package path.");
  assert.equal(errors.length, 0, `Browser errors: ${errors.join(" | ")}`);
  console.log(JSON.stringify({ checks: ["paired source and destination drawing", "linked Move pair panel", "redraw source", "redraw destination", "regular box after Move becomes item 2", "undo and redo", "saved move metadata", "non-overlapping Move exports one combined reference", "overlapping Move exports separate references", "clipboard summary references ZIP members and item numbering"], output: outputPath }, null, 2));
} finally {
  await context.close();
  await rm(profilePath, { recursive: true, force: true });
}
