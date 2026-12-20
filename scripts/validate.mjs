import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ZipArchive } from "../src/zip.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const workflowModules=['src/context-card.js','src/context-controls.js','src/review-file.js','pages/ui.js','pages/card-list.js','pages/image-source.js','pages/workspace-controls.js',
 'src/image-files.js','src/working-copy.js','src/annotation-render.js','src/duplicate.js','src/editor-drafts.js','src/import-archive.js','src/alignment.js','pages/alignment-controls.js','pages/grid-label-controls.js',
 'src/design-sessions.js','src/mockup-render.js','src/element-capture.js','src/item-order.js','src/quick-instructions.js',
 'pages/mockup.js','pages/review.js','pages/item-order-controls.js','pages/screenshot-name-controls.js','pages/quick-instruction-controls.js'];
for(const file of workflowModules){
  if(!existsSync(join(projectRoot,file)))errors.push(`Missing ${file}`);
  else{const result=spawnSync(process.execPath,['--check',join(projectRoot,file)],{encoding:'utf8'});if(result.status!==0)errors.push(`${file}: ${result.stderr}`);}
}

function fail(message) {
  errors.push(message);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${relative(projectRoot, path)} is not valid JSON: ${error.message}`);
    return null;
  }
}

const manifestPath = join(projectRoot, "manifest.json");
const manifest = readJson(manifestPath);

if (manifest) {
  if (manifest.manifest_version !== 3) fail("manifest.json must use Manifest V3.");
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || "")) {
    fail("manifest.json version must be semantic X.Y.Z.");
  }
  if (manifest.host_permissions?.length) {
    fail("The extension must not request broad host permissions.");
  }

  const referencedFiles = [
    manifest.background?.service_worker,
    manifest.options_page,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {})
  ].filter(Boolean);

  referencedFiles.forEach((path) => {
    if (!existsSync(join(projectRoot, path))) {
      fail(`Manifest references missing file: ${path}`);
    }
  });
}

const requiredFiles = [
  "README.md",
  "CHANGELOG.md",
  "icons/mark.svg",
  "pages/design.css",
  "src/background.js",
  "src/reference-capture.js",
  "src/sectional-capture.js",
  "src/db.js",
  "src/export.js",
  "src/zip.js",
  "pages/editor.html",
  "pages/sectionalizer.html",
  "pages/sectionalizer.js",
  "pages/sectionalizer.css",
  "pages/editor.css",
  "pages/editor.js",
  "pages/editor-view.js",
  "pages/annotation-overlay.js",
  "pages/measurement-tool.js",
  "src/grid.js",
  "src/box-geometry.js",
  "pages/queue.html",
  "pages/queue.css",
  "pages/queue.js",
  "pages/welcome.html",
  "pages/welcome.css",
  "pages/welcome.js"
  ,'pages/mockup.html','pages/mockup.css','pages/review.html','pages/review.css'
];

requiredFiles.forEach((path) => {
  if (!existsSync(join(projectRoot, path))) {
    fail(`Required file is missing: ${path}`);
  }
});

for (const htmlPath of ["pages/editor.html", "pages/queue.html", "pages/welcome.html", "pages/sectionalizer.html",'pages/mockup.html','pages/review.html']) {
  const absolutePath = join(projectRoot, htmlPath);
  if (!existsSync(absolutePath)) continue;
  const html = readFileSync(absolutePath, "utf8");
  if (/\son[a-z]+\s*=/i.test(html)) {
    fail(`${htmlPath} contains an inline event handler, which Manifest V3 CSP blocks.`);
  }
  if (/https?:\/\//i.test(html)) {
    fail(`${htmlPath} includes a remote URL. Extension pages must remain self-contained.`);
  }

  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const reference = match[1];
    if (
      reference.startsWith("#") ||
      reference.startsWith("data:") ||
      reference.startsWith("chrome:")
    ) {
      continue;
    }
    const referencedPath = resolve(dirname(absolutePath), reference);
    if (!existsSync(referencedPath)) {
      fail(`${htmlPath} references missing local file: ${reference}`);
    }
  }
}

for (const javascriptPath of [
  "src/background.js",
  "src/reference-capture.js",
  "src/sectional-capture.js",
  "pages/sectionalizer.js",
  "src/db.js",
  "src/export.js",
  "src/zip.js",
  "src/grid.js",
  "src/box-geometry.js",
  "pages/annotation-overlay.js",
  "pages/measurement-tool.js",
  "pages/editor.js",
  "pages/editor-view.js",
  "pages/queue.js",
  "pages/welcome.js"
]) {
  const result = spawnSync(process.execPath, ["--check", join(projectRoot, javascriptPath)], {
    encoding: "utf8"
  });
  if (result.status !== 0) {
    fail(`${javascriptPath} failed JavaScript syntax validation: ${result.stderr.trim()}`);
  }
}

const archive = new ZipArchive();
await archive.add("hello.txt", "Annotator");
await archive.add("nested/data.json", JSON.stringify({ ok: true }));
const zipBytes = new Uint8Array(await archive.build().arrayBuffer());
const zipView = new DataView(zipBytes.buffer);
if (zipView.getUint32(0, true) !== 0x04034b50) {
  fail("ZIP writer did not produce a valid local file header.");
}
if (zipView.getUint32(zipBytes.length - 22, true) !== 0x06054b50) {
  fail("ZIP writer did not produce a valid end-of-central-directory record.");
}

if (errors.length) {
  console.error(`Validation failed with ${errors.length} issue${errors.length === 1 ? "" : "s"}:`);
  errors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

console.log("Validation passed: manifest, local assets, JavaScript syntax, CSP safety, and ZIP structure.");
