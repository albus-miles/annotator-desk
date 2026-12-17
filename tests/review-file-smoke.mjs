import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { workspace } from './workspace-harness.mjs';

const desktop=process.argv.includes('--desktop');
const run=await workspace({desktop,label:'review-file'});
const {browser,page,queue,errors}=run;
try{
  const fixture=await page.evaluate(async()=>{
    const db=await import('../src/db.js');
    const {buildReviewFile}=await import('../src/review-file.js');
    const {buildListArchive}=await import('../src/export.js');
    const {readAnnotatorZip}=await import('../src/import-archive.js');
    const image=async(color,width,height)=>{
      const c=document.createElement('canvas');c.width=width;c.height=height;
      const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,height);
      return new Promise(resolve=>c.toBlob(resolve));
    };
    const list=await db.createSession('Review <b>today</b>');
    const capturedAt=new Date().toISOString(), originalBlob=await image('#34ea55',800,600);
    const marked=await image('#fe744a',412,265);
    const shot={id:'a',name:'Checkout <img src=x>',pageTitle:'HIDDEN TITLE',
      capturedAt,url:'https://example.org/cart?key=HIDDEN-QUERY#HIDDEN-HASH',originalBlob,
      croppedBaseBlob:await image('#0000ff',412,265),annotatedBlob:marked,width:412,height:265};
    const entry=await db.saveNote({...shot,sessionId:list.id,comment:'Move this <script>invalid()</script> & confirm.',
      screenshots:[shot,{...shot,id:'b',name:'Orders'}],review:{},importedReviews:[],annotations:[],
      reviewEvidence:[{...shot,id:'earlier',name:'HIDDEN HISTORY'}]});
    const text=await(await buildReviewFile(list,[entry])).text();
    const archive=await buildListArchive(list,[entry]);
    const zip=await readAnnotatorZip(archive.blob);
    const manifest=new TextDecoder().decode(await zip.read('manifest.json'));
    let rejected=false;
    try{await buildReviewFile(list,[{...entry,screenshots:[{originalBlob}]}]);}catch{rejected=true;}
    const parsed=new DOMParser().parseFromString(text,'text/html');
    const pixels=await Promise.all([...parsed.images].map(async img=>{
      const bitmap=await createImageBitmap(await(await fetch(img.src)).blob());
      const c=document.createElement('canvas'),ctx=c.getContext('2d');
      ctx.drawImage(bitmap,0,0);const pixel=[...ctx.getImageData(0,0,1,1).data];const width=bitmap.width;bitmap.close();
      return [width,pixel.slice(0,3)];
    }));
    return {rejected,manifest,text,pixels,images:parsed.images.length,markup:parsed.querySelectorAll('script,iframe,object,form').length};
  });
  assert(fixture.rejected);
  assert.equal(fixture.images,2);assert.equal(fixture.markup,0);
  assert(!/HIDDEN|https?:\/\//.test(fixture.text));
  assert(!/HIDDEN-QUERY|HIDDEN-HASH/.test(fixture.manifest));
  assert.match(fixture.manifest,/example\.org\/cart/);
  assert.match(fixture.text,/&lt;script&gt;/);
  for(const [width,pixel] of fixture.pixels){assert.equal(width,412);assert.deepEqual(pixel,[254,116,74]);}
  await queue();
  await page.locator('.note-card').waitFor();
  await page.click('#saveReview');
  await page.getByText('Review saved. Open the HTML file in a browser.',{exact:true}).waitFor();
  const folder=run.downloads;
  const names=await readdir(folder);
  const found=names.find(name=>name.endsWith('.html')) || names[0];
  assert(found);
  const saved=await readFile(path.join(folder,found),'utf8');
  assert(saved.includes('Review &lt;b&gt;today&lt;/b&gt;'));
  assert(!saved.includes('HIDDEN'));
  assert.equal(await page.locator('.note-card').count(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS offline review, saved file, crop bounds, escaped notes, excluded evidence and portable web locations');
}finally{await run.close();}
