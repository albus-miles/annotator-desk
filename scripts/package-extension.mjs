import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {root,writeArchive,assets} from './release-files.mjs';

const files=new Map();
const manifest=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));
for (const name of ['manifest.json','LICENSE','PRIVACY.md']) files.set(name,path.join(root,name));
for (const dir of ['pages','src','icons']){
  const base=path.join(root,dir);
  for(const file of await assets(base,/^[\w-]+\.(?:html|js|css|svg|png)$/)){
    if(file==='annotator-logo-1024.png') continue;
    files.set(dir+'/'+file,path.join(base,file));
  }
}
for(const item of [manifest.background.service_worker,manifest.options_page,...Object.values(manifest.icons)]) {
  if(!files.has(item)) throw Error('Missing extension asset '+item);
}
await writeArchive('annotator-desk-chrome.zip',files);
