import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
const root=path.resolve('.');
const html=`<!doctype html><div id="controls"></div><script type="module">
import { createAlignmentControls } from '/pages/alignment-controls.js';
window.selection=[{id:'a',x:100,y:100,width:80,height:50}];window.bounds={width:1000,height:700};
window.controls=createAlignmentControls({container:document.querySelector('#controls'),getSelection:()=>window.selection,getBounds:()=>window.bounds,
onCommit:(result)=>{window.lastResult=result;if(!result.error)window.selection=result.rectangles;},onSnapChange:value=>window.snap=value});
window.ready=true;</script>`;
const files=new Map([['/pages/alignment-controls.js',path.join(root,'pages/alignment-controls.js')],['/src/alignment.js',path.join(root,'src/alignment.js')]]);
const server=http.createServer(async(request,response)=>{
  if(request.url==='/'){response.setHeader('Content-Type','text/html');response.end(html);return;}
  const file=files.get(request.url);if(!file){response.writeHead(404).end();return;}
  response.setHeader('Content-Type','application/javascript');response.end(await readFile(file));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try{
  browser=await chromium.launch({headless:true,channel:'chromium'});const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.ready);
  await page.getByLabel('Alignment and snapping').click();
  assert(await page.getByRole('button',{name:'Distribute horizontally',exact:true}).isDisabled());
  await page.getByRole('button',{name:'Align right',exact:true}).click();assert.equal(await page.evaluate(()=>window.selection[0].x),920);
  await page.getByRole('checkbox',{name:'Snap boxes to guides',exact:true}).uncheck();assert.equal(await page.evaluate(()=>window.snap),false);assert.equal(await page.evaluate(()=>window.controls.enabled),false);
  await page.evaluate(()=>{window.selection=[{id:'a',x:10,y:20,width:50,height:50},{id:'b',x:150,y:70,width:100,height:50},{id:'c',x:400,y:100,width:70,height:50}];window.controls.refresh();});
  await page.getByRole('button',{name:'Distribute horizontally',exact:true}).click();
  const result=await page.evaluate(()=>window.lastResult);assert(!result.error);assert(Math.abs(result.rectangles[1].x-180)<1e-6);
  await page.evaluate(()=>{window.selection=[];window.controls.refresh();});assert(await page.getByRole('button',{name:'Align left',exact:true}).isDisabled());
  assert.deepEqual(errors,[]);console.log('PASS alignment controls: native click, disabled states, align/distribute callback and Snap toggle');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
