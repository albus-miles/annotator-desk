import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, rm, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const { parseOpenCommand, collectImages, writeReceipt } = createRequire(import.meta.url)('../desktop/direct-open.cjs');
const root = await mkdtemp(path.join(tmpdir(), 'annotator-open-unit-'));
try {
  assert.equal(parseOpenCommand(['electron','app']),null);
  const receipt=path.join(root,'receipt.json');
  assert.deepEqual(parseOpenCommand(['electron','app','--open',root,'--receipt',receipt]),{paths:[root],receipt});
  assert.deepEqual(parseOpenCommand(['--open',root,'--replace-current','--receipt',receipt]),{paths:[root],receipt,replaceCurrent:true});
  assert.deepEqual(parseOpenCommand(['--replace-current','--open',root]),{paths:[root],receipt:null,replaceCurrent:true});
  assert.throws(()=>parseOpenCommand(['--replace-current']));
  assert.throws(()=>parseOpenCommand(['--open',root,'--replace-current','--replace-current']));
  for(const args of [[],['relative.png'],['https://example.com/image.png'],[root,'--unknown'],[root,'--receipt'],[root,'--receipt','relative.json'],[root,'--receipt',receipt,'--receipt',receipt]]) assert.throws(()=>parseOpenCommand(['--open',...args]));
  for(const name of ['10.PNG','2.png','1.jpg','README.txt','manifest.json'])await writeFile(path.join(root,name),'fixture');
  // Windows CI may expose TEMP through an 8.3 alias; the importer deliberately
  // canonicalizes paths before deduplicating them.
  const expected=await Promise.all(['1.jpg','2.png','10.PNG'].map(name=>realpath(path.join(root,name))));
  assert.deepEqual(await collectImages([root,expected[0]]),expected);
  assert.deepEqual(await collectImages([expected[2],expected[0]]),[expected[2],expected[0]]);
  await assert.rejects(collectImages([path.join(root,'README.txt')]));
  const empty=path.join(root,'empty');await mkdir(empty);await assert.rejects(collectImages([empty]));
  const blank=path.join(root,'blank.png');await writeFile(blank,'');await assert.rejects(collectImages([blank]));
  const many=path.join(root,'many');await mkdir(many);for(let i=0;i<101;i++)await writeFile(path.join(many,`${i}.png`),'x');await assert.rejects(collectImages([many]));
  await writeReceipt(receipt,{status:'opened'});await assert.rejects(writeReceipt(receipt,{status:'changed'}));assert.equal(JSON.parse(await readFile(receipt,'utf8')).status,'opened');
  console.log('PASS explicit absolute-path parsing, natural folder order, explicit file order, deduplication, input limits and no-overwrite receipts');
} finally { if(!path.basename(root).startsWith('annotator-open-unit-'))throw new Error('Invalid fixture');await rm(root,{recursive:true,force:true}); }
