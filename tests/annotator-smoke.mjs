import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { chromium } from "playwright";

const extensionPath = resolve(process.argv[2] || ".");
const outputPath = resolve(process.argv[3] || "output/playwright");
const profilePath = await mkdtemp(join(tmpdir(), "annotator-playwright-"));
await mkdir(outputPath, { recursive: true });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const context = await chromium.launchPersistentContext(profilePath, {
  headless: true, channel: "chromium",
  viewport: { width: 1440, height: 960 },
  acceptDownloads: true,
  downloadsPath: join(outputPath, "downloads"),
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`
  ]
});

const errors = [];
context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const extensionOrigin = `chrome-extension://${extensionId}`;

  const loadedVersion = await worker.evaluate(() => chrome.runtime.getManifest().version);
  assert(extensionId === "kkhlaaimgjakjbdgjebjodpfcdocdgld", "Unexpected extension identity.");
  const listsPage = await context.newPage();
  listsPage.on("pageerror", (error) => errors.push(error.message));
  await listsPage.goto(`${extensionOrigin}/pages/queue.html`);
  await listsPage.waitForLoadState("domcontentloaded");
  assert((await listsPage.title()) === "Lists · Annotator Desk", "List manager title is incorrect.");
  await listsPage.getByRole("button", { name: "New list" }).click();
  await listsPage.getByPlaceholder("Design review").fill("Design review");
  await listsPage.getByRole("button", { name: "Create" }).click();
  await listsPage.getByRole("button", { name: "Design review 0" }).waitFor();
  await listsPage.screenshot({ path: join(outputPath, "lists-empty.png"), fullPage: true });

  const captureId = await listsPage.evaluate(async () => {
    const database = await new Promise((resolveDatabase, rejectDatabase) => {
      const request = indexedDB.open("annotator", 1);
      request.onsuccess = () => resolveDatabase(request.result);
      request.onerror = () => rejectDatabase(request.error);
    });
    const setting = await new Promise((resolveSetting, rejectSetting) => {
      const request = database
        .transaction("settings", "readonly")
        .objectStore("settings")
        .get("activeSessionId");
      request.onsuccess = () => resolveSetting(request.result);
      request.onerror = () => rejectSetting(request.error);
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const draw = canvas.getContext("2d");
    const gradient = draw.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, "#e8edff");
    gradient.addColorStop(1, "#b9c7ff");
    draw.fillStyle = gradient;
    draw.fillRect(0, 0, canvas.width, canvas.height);
    draw.fillStyle = "#17213d";
    draw.font = "700 58px sans-serif";
    draw.fillText("Annotator smoke test", 82, 128);
    draw.fillStyle = "#ffffff";
    draw.fillRect(82, 190, 1116, 410);
    draw.fillStyle = "#43507a";
    draw.font = "32px sans-serif";
    draw.fillText("Draw two regions here", 130, 275);
    const blob = await new Promise((resolveBlob) => canvas.toBlob(resolveBlob, "image/png"));
    const id = `capture-smoke-${Date.now()}`;
    await new Promise((resolveWrite, rejectWrite) => {
      const transaction = database.transaction("captures", "readwrite");
      transaction.objectStore("captures").put({
        id,
        sessionId: setting.value,
        originalBlob: blob,
        capturedAt: new Date().toISOString(),
        pageTitle: "Annotator Smoke Test",
        url: "https://example.com/annotator-smoke-test",
        viewport: { width: 1280, height: 720 },
        scroll: { x: 0, y: 0 },
        devicePixelRatio: 1
      });
      transaction.oncomplete = resolveWrite;
      transaction.onerror = () => rejectWrite(transaction.error);
    });
    database.close();
    return id;
  });

  const editorPage = await context.newPage();
  editorPage.on("pageerror", (error) => errors.push(error.message));
  await editorPage.goto(`${extensionOrigin}/pages/editor.html?capture=${captureId}`);
  await editorPage.waitForLoadState("domcontentloaded");
  await editorPage.locator("#canvasLoading").waitFor({ state: "hidden" });
  assert((await editorPage.title()) === "Annotate capture · Annotator Desk", "Editor title is incorrect.");
  assert(
    await editorPage.locator("#generalComment").evaluate((element) => element === document.activeElement),
    "Whole-image comment was not focused on open."
  );
  assert(
    (await editorPage.getByRole("button", { name: "Box", exact: true }).getAttribute("aria-pressed")) === "true",
    "Box was not the default tool."
  );

  await editorPage.getByRole("button", { name: "Select" }).click();
  assert(
    (await editorPage.getByRole("button", { name: "Outline" }).getAttribute("aria-pressed")) === "false",
    "Outline remained selected while Select was active."
  );
  await editorPage.getByRole("button", { name: "Box", exact: true }).click();

  const canvas = editorPage.locator("#annotationCanvas");
  const bounds = await canvas.boundingBox();
  assert(bounds, "Annotation canvas was not visible.");
  await editorPage.mouse.move(bounds.x + 150, bounds.y + 175);
  await editorPage.mouse.down();
  await editorPage.mouse.move(bounds.x + 390, bounds.y + 350, { steps: 8 });
  await editorPage.mouse.up();
  assert((await editorPage.locator("#regionList textarea").count()) === 1, "First box was not created.");
  assert(
    (await editorPage.getByRole("button", { name: "Box", exact: true }).getAttribute("aria-pressed")) === "true",
    "Box tool switched away after drawing."
  );

  await editorPage.mouse.move(bounds.x + 520, bounds.y + 220);
  await editorPage.mouse.down();
  await editorPage.mouse.move(bounds.x + 790, bounds.y + 430, { steps: 8 });
  await editorPage.mouse.up();
  const regionFields = editorPage.locator("#regionList textarea");
  assert((await regionFields.count()) === 2, "Second box was not created while Box remained active.");
  await regionFields.nth(0).fill("Update the first marked region.");
  await regionFields.nth(1).fill("Update the second marked region.");
  await editorPage.screenshot({ path: join(outputPath, "editor-two-boxes.png"), fullPage: true });

  await editorPage.getByRole("button", { name: "Add to List" }).click();
  const addDialog = editorPage.getByRole("dialog");
  await addDialog.waitFor();
  await addDialog.getByRole("button", { name: "Add", exact: true }).click();
  await editorPage.getByRole("heading", { name: "Added to Design review" }).waitFor();
  assert(
    (await editorPage.getByRole("button", { name: "Complete list" }).count()) === 1,
    "Next-step completion action is missing."
  );
  assert(
    (await editorPage.getByRole("button", { name: "Annotate another in a new list" }).count()) === 1,
    "New-list continuation action is missing."
  );
  assert(
    (await editorPage.getByRole("button", { name: "Annotate another in the same list" }).count()) === 1,
    "Same-list continuation action is missing."
  );
  await editorPage.screenshot({ path: join(outputPath, "editor-next-actions.png"), fullPage: true });
  await editorPage.getByRole("button", { name: "Close" }).click();
  if (!editorPage.isClosed()) await editorPage.close();

  await listsPage.reload();
  await listsPage.getByRole("button", { name: "Design review 1" }).waitFor();
  assert((await listsPage.locator(".note-card").count()) === 1, "Saved annotation did not appear.");
  await listsPage.getByRole("button", { name: "Rename" }).click();
  const nameDialog = listsPage.getByRole("dialog");
  await nameDialog.getByLabel("Name").fill("Design review Daily");
  await nameDialog.getByRole("button", { name: "Rename" }).click();
  await listsPage.getByRole("button", { name: "Design review Daily 1" }).waitFor();

  await listsPage.evaluate(() => {
    window.__annotatorCopiedSummary = "";
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (value) => {
        window.__annotatorCopiedSummary = value;
      }
    });
  });
  await listsPage.getByRole("button", { name: "Complete" }).click();
  await listsPage.getByRole("heading", { name: "This list is empty" }).waitFor({ timeout: 30_000 });
  const copiedSummary = await listsPage.evaluate(() => window.__annotatorCopiedSummary);
  assert(copiedSummary.startsWith("Item 1 - "), "Copied output must start with the ordered list.");
  assert(!copiedSummary.includes("Read START-HERE.md"), "Copied output must omit the introductory instructions.");
  assert(copiedSummary.includes("Update the second marked region."), "Lists completion must include the saved item instructions.");
  assert(!copiedSummary.includes(join(outputPath, "downloads") + sep), "Copied summaries must omit local directories.");
  assert(/"[^"\\/\r\n]+\.zip"/i.test(copiedSummary), "Copied summary needs a portable filename.");
  assert(
    (await listsPage.getByRole("button", { name: "Design review Daily 0" }).count()) === 1,
    "Completed list was removed instead of cleared."
  );
  await listsPage.screenshot({ path: join(outputPath, "lists-after-complete.png"), fullPage: true });

  assert(errors.length === 0, `Browser errors: ${errors.join(" | ")}`);
  console.log(
    JSON.stringify(
      {
        extensionId, loadedVersion,
        checks: [
          "branding",
          "persistent lists",
          "default focus",
          "default box tool",
          "consecutive boxes",
          "Add to List flow",
          "rename",
          "complete and clear",
          "clipboard file summary"
        ]
      },
      null,
      2
    )
  );
} finally {
  await context.close();
  await rm(profilePath, { recursive: true, force: true });
}
