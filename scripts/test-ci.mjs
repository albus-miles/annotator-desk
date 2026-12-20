import { spawn } from 'node:child_process';
import { mkdir,writeFile } from 'node:fs/promises';
import path from 'node:path';

// Every browser test owns its own profile/server/output. Two workers keep the
// protected check comprehensive without serial startup costs for every fixture.
const tests=[
 ['context-smoke.mjs'],['review-file-smoke.mjs'],['working-copy-smoke.mjs'],['design-workspace-smoke.mjs'],['workspace-unit.mjs'],['workspace-smoke.mjs'],['workspace-benchmark.mjs'],['library-smoke.mjs'],['reference-capture-unit.mjs'],['reference-capture-smoke.mjs'],['box-ratio-unit.mjs'],['measurement-tool-smoke.mjs'],
 ['copy-screenshot-smoke.mjs'],['editor-view-smoke.mjs'],['editor-stability-smoke.mjs'],['outside-draw-smoke.mjs'],['reorder-screenshots-smoke.mjs'],
 ['grid-zoom-smoke.mjs'],['box-geometry.mjs'],['grid-rails-locks-smoke.mjs'],['box-resize-smoke.mjs'],['linked-cards-smoke.mjs'],
 ['link-existing-smoke.mjs'],['sectionalizer-smoke.mjs'],['sectionalizer-smoke.mjs','--mobile'],['capture-append-smoke.mjs'],
 ['alignment-unit.mjs'],['alignment-controls-smoke.mjs'],['grid-labels-unit.mjs'],['grid-label-controls-smoke.mjs'],
 ['archive-drafts-smoke.mjs'],['workflow-label-copy-smoke.mjs'],['workflow-navigation-alignment-smoke.mjs'],['workflow-recovery-gap-smoke.mjs'],
 ['review-fingerprint-unit.mjs'],['design-tools-smoke.mjs'],['element-capture-smoke.mjs'],['item-order-unit.mjs'],
 ['item-order-name-controls-smoke.mjs'],['editor-order-name-smoke.mjs'],['story-quick-unit.mjs'],['story-quick-smoke.mjs'],['review-evidence-export-smoke.mjs'],['design-editor-launch-smoke.mjs']
];
await mkdir('output/ci',{recursive:true});let next=0,failed=false,passed=0;const outcomes=[];
async function worker(){while(next<tests.length&&!failed){
 const args=tests[next++],name=args.join(' '),started=Date.now();
 const result=await new Promise(resolve=>{
  const child=spawn(process.execPath,[path.join('tests',args[0]),...args.slice(1)],{stdio:['ignore','pipe','pipe']});let output='';
  const collect=data=>{output=(output+data.toString()).slice(-200000);};child.stdout.on('data',collect);child.stderr.on('data',collect);
  child.on('error',error=>resolve({code:1,output:output+error.message}));child.on('close',code=>resolve({code,output}));
 });
 await writeFile(path.join('output/ci',name.replace(/[^a-z0-9.-]+/gi,'_')+'.log'),result.output);
 outcomes.push({test:name,code:result.code,durationMs:Date.now()-started});
 if(result.code!==0){failed=true;console.error(`FAIL ${name}\n${result.output.slice(-6000)}`);}else{passed++;console.log(`PASS ${name} (${Math.round((Date.now()-started)/1000)}s)`);}
}}
await Promise.all([worker(),worker()]);await writeFile('output/ci/results.json',JSON.stringify({passed,total:tests.length,failed,outcomes},null,2));console.log(`${passed}/${tests.length} checks passed`);if(failed)process.exitCode=1;
