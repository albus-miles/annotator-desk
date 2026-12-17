import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {root,writeArchive,assets,sha256} from '../../scripts/release-files.mjs';

if(process.platform!=='win32'||process.arch!=='x64')throw Error('Use Windows x64 to build this release.');
const source=path.join(root,'desktop-app');
const runtime=path.join(source,'node_modules/electron/dist');
const pkg=JSON.parse(await readFile(path.join(source,'package.json'),'utf8'));
const build=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));
const {name,version,productName,main,type,license}=pkg;
if (version!==build.version || (await readFile(path.join(runtime,'version'),'utf8')).trim()!==pkg.devDependencies.electron) throw Error('Check runtime and product versions.');
const files=new Map();
const add=(name,input)=>files.set('Annotator Desk/'+name,input);
const app=(name,input)=>add('runtime/resources/app/'+name,input);
const runtimeFiles=await assets(runtime,/^(?:locales\/[\w-]+\.pak|[\w.-]+\.(?:dll|bin|dat|pak)|electron\.exe|version|LICENSE|LICENSES\.chromium\.html|vk_swiftshader_icd\.json)$/i);
for(const required of ['electron.exe','LICENSE','LICENSES.chromium.html','resources.pak','locales/en-US.pak']){
  if(!runtimeFiles.includes(required))throw Error('Missing dependency '+required);
}
for(const file of runtimeFiles)add('runtime/'+file,path.join(runtime,file));
for (const dir of ['desktop','pages','src','icons']) {
  const base=path.join(source,dir);
  for(const file of await assets(base,/^[\w-]+\.(?:js|cjs|html|css|svg|png|ico)$/))app(dir+'/'+file,path.join(base,file));
}
app('package.json',Buffer.from(JSON.stringify({name,version,productName,main,type,license},null,2)+'\n'));
for(const file of [
  'koffi/index.cjs','koffi/package.json','koffi/LICENSE.txt','koffi/src/koffi/index.cjs','koffi/src/koffi/src/static.cjs',
  '@koromix/koffi-win32-x64/index.js','@koromix/koffi-win32-x64/package.json','@koromix/koffi-win32-x64/win32_x64/koffi.node'
])app('node_modules/'+file,path.join(source,'node_modules',file));
add('LICENSE.txt',path.join(root,'LICENSE'));
add('Privacy.txt',path.join(root,'PRIVACY.md'));
add('Start Annotator Desk.cmd',Buffer.from('@echo off\r\nstart "" "%~dp0runtime\\electron.exe"\r\n'));
add('Read me.txt', Buffer.from([
  'Annotator Desk '+version,'',
  'Extract the entire folder. Double-click Start Annotator Desk.cmd or open runtime\\electron.exe.',
  'The app runs without a setup wizard. Keep the runtime folder together.',
  'The app has no publisher signature. Your operating system may restrict unsigned software.',
  'For an update, close the app and extract the new version to a fresh folder.',
  'Drafts and lists are stored separately in the current user profile. See Privacy.txt.',
  'Electron and Chromium license notices are in runtime. The Koffi license is under runtime\\resources\\app\\node_modules\\koffi.',
  'Electron executable SHA-256 '+sha256(await readFile(path.join(runtime,'electron.exe'))),''
].join('\r\n')));
await writeArchive('annotator-desk-windows-x64.zip',files);
