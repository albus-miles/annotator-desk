import {createHash} from 'node:crypto';
import {open, mkdir, readFile, readdir, writeFile, lstat} from 'node:fs/promises';
import path from 'node:path';
import {crc32, deflateRaw} from 'node:zlib';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const compress = promisify(deflateRaw);
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const releaseDir = path.join(root,'dist');

// Directory entries are selected by the caller. Never package the working directory.
export async function assets(folder, allowed) {
  const files=[];
  async function walk(parent) {
    for(const item of await readdir(path.join(folder,parent),{withFileTypes:true})) {
      const name=parent ? parent+'/'+item.name : item.name;
      if(item.isSymbolicLink()) throw new Error('Unexpected symlink: '+name);
      if(item.isDirectory()) await walk(name);
      else if(item.isFile() && allowed.test(name)) files.push(name);
    }
  }
  await walk('');
  return files.sort();
}

// A deterministic ZIP32 writer with a fixed timestamp and no machine metadata.
// Compress each file separately to avoid keeping the full runtime in memory.
export async function writeArchive(filename, entries) {
  await mkdir(releaseDir,{recursive:true});
  if(!entries.size || entries.size>65535) throw Error('Invalid number of release files');
  const file=await open(path.join(releaseDir,filename),'w');
  const checksum=createHash('sha256'), central=[];
  const seen=new Set();
  let offset=0;
  const append=async bytes=>{
    if (offset+bytes.length>=2**32) throw Error('Release archive is too large');
    await file.writeFile(bytes);
    checksum.update(bytes);
    offset+=bytes.length;
  };
  try{
    for(const key of [...entries.keys()].sort()){
      if(seen.has(key.toLowerCase()) || /[\\:\x00-\x1f]/.test(key) || key.split('/').some(part=>!part||part==='..'||part==='.')) throw Error('Invalid archive member '+key);
      seen.add(key.toLowerCase());
      const input=entries.get(key);
      if (typeof input==='string' && !(await lstat(input)).isFile())throw Error('Expected regular file '+key);
      const bytes=typeof input==='string'?await readFile(input):input;
      const buffer=await compress(bytes,{level:6});
      const name=Buffer.from(key);
      if(name.length>65535||bytes.length>=2**32)throw Error('Member exceeds ZIP32 limits');
      const header=Buffer.alloc(30);
      header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4);
      header.writeUInt16LE(0x0800,6); header.writeUInt16LE(8,8);
      header.writeUInt16LE(33,12); // January 1, 1980
      header.writeUInt32LE(crc32(bytes),14);
      header.writeUInt32LE(buffer.length,18); header.writeUInt32LE(bytes.length,22);
      header.writeUInt16LE(name.length,26);
      const entry=Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);
      header.copy(entry,6,4);
      entry.writeUInt32LE(offset,42);
      central.push(entry,name);
      await append(header);await append(name);await append(buffer);
    }
    const start=offset;
    await append(Buffer.concat(central));
    const end=Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(entries.size,8);end.writeUInt16LE(entries.size,10);
    end.writeUInt32LE(offset-start,12);end.writeUInt32LE(start,16);
    await append(end);
  }finally{await file.close();}
  const hash=checksum.digest('hex');
  await writeFile(path.join(releaseDir,filename+'.sha256'),hash+'  '+filename+'\n');
  console.log('Created '+filename+' with '+entries.size+' files, '+offset+' bytes.');
}
