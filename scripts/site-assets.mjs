import { mkdir, copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import {root} from './release-files.mjs';

const check=process.argv.includes('--check');
const files=['annotation-render.js','grid.js','review-file.js','context-card.js','context-controls.js'].map(name=>['src/'+name,'docs/lib/'+name]);
files.push(['icons/mark.svg','docs/mark.svg']);
if(!check)await mkdir(path.join(root,'docs/lib'),{recursive:true});
for(const [from,to] of files){
  if(check){
    const [a,b]=await Promise.all([from,to].map(name=>readFile(path.join(root,name))));
    if(!a.equals(b))throw Error('Refresh '+to+' using node scripts/site-assets.mjs');
  }else await copyFile(path.join(root,from),path.join(root,to));
}
console.log('Demo assets match the app.');
