import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const installed = process.argv.includes('--installed');
if(installed && !path.isAbsolute(process.env.ANNOTATOR_PORTABLE_DIR || '')) {
  throw Error('Set ANNOTATOR_PORTABLE_DIR to the absolute directory containing the extracted runtime folder.');
}
const tests = [
  ...(!installed ? ['direct-open-unit.mjs'] : []), 'direct-open-smoke.mjs',
  ...(!installed ? ['design-sync-unit.mjs', 'screenshot-folder-smoke.mjs', 'native-design-endpoints-smoke.mjs'] : []),
  'box-resize-smoke.mjs', 'move-smoke.mjs', 'linked-cards-smoke.mjs',
  'intent-tools-smoke.mjs', 'multi-screenshot-smoke.mjs',
  'parity-workflows-smoke.mjs', 'design-tools-native-smoke.mjs', 'editor-stability-smoke.mjs', 'library-smoke.mjs',
  'workspace-smoke.mjs', 'capture-batch-smoke.mjs', 'design-workspace-smoke.mjs', 'working-copy-smoke.mjs', 'review-file-smoke.mjs','context-smoke.mjs'
];
const output = path.join('output', installed ? 'installed-parity' : 'parity-ci');
await mkdir(output, { recursive: true });
let next = 0, failed = false, passed = 0;
const outcomes = [];
async function worker() {
  while (next < tests.length && !failed) {
    const test = tests[next++], started = Date.now();
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, [path.join('tests', test)], {
        env: { ...process.env, ...(installed ? { ANNOTATOR_INSTALLED_TEST: '1' } : {}) },
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
      });
      let text = '';
      const collect = bytes => { text = (text + bytes.toString()).slice(-200000); };
      child.stdout.on('data', collect); child.stderr.on('data', collect);
      child.once('error', error => resolve({ code: 1, text: text + error.message }));
      child.once('close', code => resolve({ code, text }));
    });
    await writeFile(path.join(output, test + '.log'), result.text);
    outcomes.push({ test, code: result.code, durationMs: Date.now() - started });
    if (result.code !== 0) { failed = true; console.error(`FAIL ${test}\n${result.text.slice(-6000)}`); }
    else { passed++; console.log(`PASS ${test} (${Math.round((Date.now() - started) / 1000)}s)`); }
  }
}
// Windows drag sessions and native capture windows share one desktop.
await worker();
await writeFile(path.join(output, 'results.json'), JSON.stringify({ installed, passed, total: tests.length, failed, outcomes }, null, 2));
console.log(`${passed}/${tests.length} desktop parity checks passed`);
if (failed) process.exitCode = 1;
