import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const names = ['box-resize', 'linked-cards', 'intent-tools', 'multi-screenshot', 'move'];
const dbVersion = fs.readFileSync(path.join(root, 'src/db.js'), 'utf8').match(/const DB_VERSION\s*=\s*(\d+)\s*;/)?.[1];
if (!dbVersion) throw new Error('Desktop DB version was not found; refusing mismatched fixtures.');
function replace(source, pattern, replacement, label, expected = 1) {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  const matches = [...source.matchAll(new RegExp(pattern.source, flags))];
  if (matches.length !== expected) throw new Error(`${label}: expected ${expected} adaptation point(s), found ${matches.length}.`);
  return source.replace(pattern, replacement);
}
const assertions = source => [...source.matchAll(/\bassert(?:\.|\()/g)].length;
const generated = [];
for (const name of names) {
  const original = fs.readFileSync(path.resolve(root, '../tests', `${name}-smoke.mjs`), 'utf8').replaceAll('\r\n', '\n');
  let source = replace(original, /import \{ chromium \} from ['"]playwright['"];/, "import { launchEditorTest, nativeButton } from './editor-harness.mjs';", `${name} harness import`);
  const launchPattern=/await chromium.launchPersistentContext\((profile|profilePath),\s*\{[\s\S]*?\}\);/;
  const launch=source.match(launchPattern),viewport=launch?.[0].match(/viewport:\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/);
  if(!viewport)throw new Error(`${name}: explicit source viewport was not found.`);
  source = replace(source, launchPattern, (_match,profile)=>`await launchEditorTest(${profile},{viewport:{width:${viewport[1]},height:${viewport[2]}}});`, `${name} Electron launch and source viewport`);
  source = replace(source, /  let \[worker\][\s\S]*?const (origin|extensionOrigin)\s*=\s*`chrome-extension:\/\/\$\{new URL\(worker.url\(\)\).host\}`;/, `  const $1 = ${name === 'move' ? 'context' : 'browser'}.origin;`, `${name} file origin`);
  const urls = [...source.matchAll(/chrome.runtime.getURL\(['"]src\/([^'"]+)['"]\)/g)].length;
  if (!urls) throw new Error(`${name}: no source-module imports found.`);
  source = replace(source, /chrome.runtime.getURL\(['"]src\/([^'"]+)['"]\)/g, "'../src/$1'", `${name} local imports`, urls);
  const buttonPattern=/getByRole\((['"])button\1,\s*\{\s*name:\s*(['"])([^'"\n]+)\2\s*\}\)/g;
  const buttonMatches=[...source.matchAll(buttonPattern)].length;
  if(buttonMatches)source=replace(source,buttonPattern,(_match,quote,textQuote,label)=>`getByRole(${quote}button${quote}, { name: ${textQuote}${label}${textQuote}, exact: true })`,`${name} exact button names`,buttonMatches);
  const pageButtons=/\b(page|editor|seedPage)\.getByRole\((['"])button\2,\s*\{\s*name(?:\s*:\s*((['"])[^'"\n]+\4))?\s*,\s*exact:\s*true\s*\}\)/g;
  const toolbarCalls=[...source.matchAll(pageButtons)].length;
  if(!toolbarCalls)throw new Error(`${name}: no native button adaptation points found.`);
  source=replace(source,pageButtons,(_match,scope,_quote,literal)=>`nativeButton(${scope},${literal||'name'})`,`${name} stable toolbar controls`,toolbarCalls);
  if (name === 'box-resize') source = replace(source, /  await page.screenshot\(\{path:join\(output,'resizable-boxes.png'\)\}\);/, "  if (process.env.ANNOTATOR_TEST_NO_SCREENSHOT !== '1') await page.screenshot({path:join(output,'resizable-boxes.png')});", `${name} evidence capture`);
  if(name==='box-resize')source=replace(source,/await hover\(([\d,]+)\);assert.equal\(await canvas.evaluate\(el=>el.style.cursor\),'([^']+)'\);/g,
    (_match,coordinates,cursor)=>`await hover(${coordinates});await page.waitForFunction(expected=>document.querySelector('#annotationCanvas').style.cursor===expected,'${cursor}');assert.equal(await canvas.evaluate(el=>el.style.cursor),'${cursor}');`,`${name} native pointer reaction`,2);
  if(name==='intent-tools')source=replace(source,/  const shot=n=>page.getByRole\('tab',\{name:`Screenshot \$\{n\}`,exact:true\}\)\.click\(\);/,
    "  const shot=async n=>{await page.getByRole('tab',{name:`Screenshot ${n}`,exact:true}).click();await page.waitForFunction(n=>!document.querySelector('#editorApp').inert&&[...document.querySelectorAll('[role=\"tab\"]')][n-1]?.getAttribute('aria-selected')==='true',n);};",`${name} wait for native image switch`);
  if (name === 'multi-screenshot') {
    source = replace(source, /  let copied = "";[\s\S]*?  const closed =/, '  const closed =', `${name} remove browser clipboard mock`);
    source = replace(source, /  const closed = page.waitForEvent\("close"\);/, '  const nativeCloseStarted=Date.now();\n  const closed = page.waitForEvent("close",{timeout:30000});\n  void closed.catch(()=>{});', `${name} bounded native completion wait`);
    source = replace(source, /  await closed;/, '  await closed;\n  const copied = await browser.clipboardText();', `${name} native clipboard assertion`);
    source = replace(source, /  const copied = await browser.clipboardText\(\);/, '  const copied = await browser.clipboardText();\n  if(process.env.ANNOTATOR_TEST_VIEWPORT_DIAGNOSTICS_DIR)console.log(`Native completion closed in ${Date.now()-nativeCloseStarted}ms`);', `${name} completion timing diagnostic`);
    source = replace(source, /await current.locator\('#toast'\).textContent\(\)/, "await current.locator('#toast').textContent().catch(()=>'Editor closed while collecting diagnostics')", `${name} preserve original failure`);
  }
  if (name === 'move') {
    source = replace(source, /indexedDB.open\("annotator",\s*1\)/g, `indexedDB.open("annotator", ${dbVersion})`, `${name} DB version`, 2);
    source = replace(source, /  let copiedSummary = "";[\s\S]*?  const editorClosed =/, '  const editorClosed =', `${name} remove browser clipboard mock`);
    source = replace(source, /  const editorClosed = editor.waitForEvent\("close"\);/, '  const nativeCloseStarted=Date.now();\n  const editorClosed = editor.waitForEvent("close",{timeout:30000});\n  void editorClosed.catch(()=>{});', `${name} bounded native completion wait`);
    source = replace(source, /  await editorClosed;/, '  await editorClosed;\n  const copiedSummary = await context.clipboardText();', `${name} native clipboard assertion`);
    source = replace(source, /  const copiedSummary = await context.clipboardText\(\);/, '  const copiedSummary = await context.clipboardText();\n  if(process.env.ANNOTATOR_TEST_VIEWPORT_DIAGNOSTICS_DIR)console.log(`Native completion closed in ${Date.now()-nativeCloseStarted}ms`);', `${name} completion timing diagnostic`);
  }
  if (/\bchrome\.|chrome-extension:|chromium|serviceWorkers|navigator\.clipboard|exposeFunction\(/.test(source)) throw new Error(`${name}: browser-only fixture or clipboard mock remains.`);
  if (assertions(source) !== assertions(original)) throw new Error(`${name}: adaptation changed the source assertion count.`);
  const syntax = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: source, encoding: 'utf8' });
  if (syntax.status !== 0) throw new Error(`${name}: generated JavaScript failed syntax validation: ${syntax.stderr}`);
  generated.push({ name, source: '// Generated by scripts/sync-editor-tests.mjs from the Chrome behavior regression.\n' + source });
}
// Check every adapter before writing, avoiding a partly generated test suite.
for (const { name, source } of generated) fs.writeFileSync(path.join(root, 'tests', `${name}-smoke.mjs`), source);
console.log(`PASS adapted ${generated.length} behavior suites for isolated Electron, preserving all source assertions and native clipboard IPC.`);
