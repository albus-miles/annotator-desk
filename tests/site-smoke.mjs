import {checkExamples} from './examples-smoke.mjs';
import {checkQuickReview} from './quick-review.mjs';
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import path from 'node:path';
import {root} from '../scripts/release-files.mjs';

const site = path.resolve(root,'docs');
const output=path.join(root,'output/site');
await mkdir(output,{recursive:true});
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
  try{
    const name=new URL(req.url, 'http://127.0.0.1').pathname;
    const file=path.resolve(site,name==='/'?'index.html':'.'+name);
    if (!file.startsWith(site+path.sep) || !types[path.extname(file)])throw Error('Unknown file');
    const bytes=await readFile(file);
    res.writeHead(200,{'Content-Type':types[path.extname(file)]});res.end(bytes);
  }catch{res.writeHead(404);res.end();}
});
const live=process.argv[2];
if (!live)await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=live||'http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({channel:'chromium',headless:true});
try{
  const errors=[],page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',response=>{if (response.status()>=400) errors.push(response.url()+' '+response.status());});
  page.setDefaultTimeout(15000);
  await page.goto(url);
  await page.locator('#handle').waitFor();
  await page.locator('.shot img').evaluate(el=>el.decode());
  assert(await page.locator('#postcard').evaluate(el=>el.width===1100));
  for(const width of [1440,390,320,768,1024,1920]){
    await page.setViewportSize({width,height:width<600?840:1000});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Side overflow '+width);
    if(width===1440||width===390)await page.screenshot({path:path.join(output,'web-'+width+'.png'),fullPage:true});
  }
  if(live){
    const links=await page.locator('[data-link]').evaluateAll(links=>links.map(link=>link.href));
    assert(links.length>=6&&links.every(link=>link.startsWith('https://github.com/')));
  }
  const handle=page.locator('#handle');
  const start=await handle.boundingBox();
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await page.mouse.down();await page.mouse.move(start.x+start.width/2+45,start.y+start.height/2-55,{steps:6});await page.mouse.up();
  assert((await handle.boundingBox()).x>start.x+40);
  await page.fill('#instruction','Check the revised placement.');
  const pending = page.waitForEvent('download');await page.click('#sample');const file=await pending;
  const saved=path.join(output,'sample.png');
  await file.saveAs(saved);
  const snapshot=await readFile(saved);
  assert.equal(snapshot.readUInt32BE(16),1100);
  assert(snapshot.readUInt32BE(20)>720);
  assert.equal(file.suggestedFilename(),'UI-changes.png');
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      async write(items){window.imageBytes=(await items[0].getType('image/png')).size;}
    }});
  });
  await page.click('#copy');
  await page.waitForFunction(()=>window.imageBytes>0);
  assert.equal(await page.evaluate(()=>window.imageBytes),snapshot.length);
  await page.click('#reset');assert(Math.abs((await handle.boundingBox()).x-start.x)<1);
  assert.deepEqual(errors,[]);
  console.log('PASS demo on six viewport sizes, interactive move, reset, copy and real PNG download');
  await checkQuickReview(browser,url,output);
  await checkExamples(browser,url,output);
}finally{await browser.close();if(!live)server.close();}
