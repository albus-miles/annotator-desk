import { mkdtemp,mkdir,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { syncDesign } from '../scripts/sync-design.mjs';

const temporary=await mkdtemp(path.join(tmpdir(),'annotator-design-sync-')),extension=path.resolve('..');
const files=['src/design-sessions.js','src/mockup-render.js','pages/mockup.html','pages/mockup.css','pages/mockup.js','pages/review.html','pages/review.css','pages/review.js','pages/design.css','pages/ui.js'];
try{
 await mkdir(path.join(temporary,'src'),{recursive:true});await writeFile(path.join(temporary,'src/db.js'),'native DB v2 sentinel');
 const sourceBefore=await Promise.all(files.map(file=>readFile(path.join(extension,file),'utf8')));
 syncDesign({extension,root:temporary});const first=await Promise.all(files.map(file=>readFile(path.join(temporary,file),'utf8')));
 syncDesign({extension,root:temporary});const second=await Promise.all(files.map(file=>readFile(path.join(temporary,file),'utf8')));
 assert.deepEqual(second,first);assert.deepEqual(await Promise.all(files.map(file=>readFile(path.join(extension,file),'utf8'))),sourceBefore);
 assert.equal(await readFile(path.join(temporary,'src/db.js'),'utf8'),'native DB v2 sentinel');
 for(const text of [first[0],first[4],first[7]])assert(!text.includes('chrome.'));
 for(const text of [first[2],first[5]]){assert(text.includes('Content-Security-Policy'));assert(text.includes("script-src 'self'"));assert(text.includes("object-src 'none'"));assert(text.includes('Annotator Desk'));
 }
 for(const text of [first[4],first[7]]){assert(text.includes('beforeunload'));assert(text.includes('desktopUnsaved=true'));assert(text.includes('desktopUnsaved=false'));}
 for(const api of ['findDesign','openDesign','focusWindow','findEditor','appendToEditor','openEditorFresh','downloadDesign','refreshDesignReview'])assert(first[0].includes(`window.desktop.${api}`));
 assert(first[7].includes('window.desktop.onDesignReviewRefresh'));
 assert(!first[4].includes('design-session-probe'));assert(!first[7].includes('design-session-probe'));
 console.log('PASS deterministic desktop design generation, read-only Chrome sources, preserved native DB, CSP, native bridge and unsaved guards');
}finally{if(!temporary.startsWith(path.resolve(tmpdir())+path.sep)||!path.basename(temporary).startsWith('annotator-design-sync-'))throw new Error('Unexpected sync test directory');await rm(temporary,{recursive:true,force:true});}
