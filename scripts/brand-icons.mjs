// Render our vector app mark to the raster sizes Chrome and Windows consume.
import { chromium } from 'playwright';
import { readFile,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('..', import.meta.url));
const svg=await readFile(path.join(root,'icons/mark.svg'),'utf8');
const browser=await chromium.launch({headless:true,channel:'chromium'});
try {
  const page=await browser.newPage();
  const sizes=[16,24,32,48,64,128,256];
  const images=[];
  for(const size of [...sizes,1024]){
    const png=Buffer.from(await page.evaluate(async ({svg,size})=>{
      const image=new Image();
      image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=size;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0,size,size);
      return canvas.toDataURL().split(',')[1];
    },{svg,size}),'base64');
    if(size!==1024)images.push(png);
    if([16,32,48,128,1024].includes(size)) for(const folder of ['icons','desktop-app/icons']){
      await writeFile(path.join(root,folder,size===1024?'annotator-logo-1024.png':'icon-'+size+'.png'),png);
    }
  }
  await writeFile(path.join(root,'desktop-app/icons/mark.svg'),svg);
  const header=Buffer.alloc(6+16*images.length);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(images.length,4);
  let offset=header.length;
  for(const [i,bytes] of images.entries()){
    const base=6+i*16;
    header[base]=header[base+1]=sizes[i]%256;
    header.writeUInt16LE(1,base+4);
    header.writeUInt16LE(32,base+6);
    header.writeUInt32LE(bytes.length,base+8);
    header.writeUInt32LE(offset,base+12);
    offset+=bytes.length;
  }
  await writeFile(path.join(root,'desktop-app/icons/annotator.ico'),Buffer.concat([header,...images]));
}finally{await browser.close();}
